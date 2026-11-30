"use client";

import { ChartSkeleton } from "@/components/ui/skeleton";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Camera,
  ChevronDown,
  Crosshair,
  Expand,
  GitCommitHorizontal,
  Magnet,
  Minus,
  MoveUpRight,
  Rows3,
  Slash,
  Trash2,
  Type,
} from "lucide-react";
import { dispose, init, registerYAxis, type Chart, type KLineData } from "klinecharts";
import { price, usd, type Candle } from "@/lib/gateway";
import { continuous } from "@/lib/candles";
import { useFollowedTrades } from "@/lib/followed-trades";
import { TraderPins } from "./trader-pins";
import type { BookState } from "./use-token-book";
import { useSmartWallets } from "@/lib/labels";
import { useFeatures } from "@/lib/features";

const INTERVALS = [
  { label: "5s", secs: 5 },
  { label: "15s", secs: 15 },
  { label: "1m", secs: 60 },
  { label: "5m", secs: 300 },
  { label: "15m", secs: 900 },
  { label: "1h", secs: 3600 },
];

const MAIN_INDICATORS = ["MA", "EMA", "BOLL"] as const;
const SUB_INDICATORS = ["VOL", "MACD", "RSI"] as const;

const TOOLS = [
  { name: null, label: "Crosshair", icon: Crosshair },
  { name: "segment", label: "Trend line", icon: Slash },
  { name: "rayLine", label: "Ray", icon: MoveUpRight },
  { name: "horizontalStraightLine", label: "Horizontal line", icon: Minus },
  { name: "priceLine", label: "Price line", icon: GitCommitHorizontal },
  { name: "priceChannelLine", label: "Channel", icon: Rows3 },
  { name: "fibonacciLine", label: "Fibonacci", icon: ArrowUpRight },
  { name: "simpleAnnotation", label: "Note", icon: Type },
] as const;

/** Marker letters: D dev, W whale, E early buyer, then B buy or S sell. */
const MARKS = {
  dev: { letter: "D", color: "#e0a63e", label: "Creator" },
  smart: { letter: "S", color: "#e4e4e7", label: "Smart wallet" },
  whale: { letter: "W", color: "#67e8f9", label: "Whale, 5 SOL or more" },
  sniper: { letter: "E", color: "#e5484d", label: "Sniper exit" },
};

type Mode = "mc" | "price";
type Unit = "usd" | "sol";

/** Fallback for tokens outside our decoder: one sample per second from the live feed,
 *  kept for the browser session. */
const SAMPLES = new Map<string, Candle[]>();

/** The y-axis reads the current formatter from here, so labels read $3.89K, not 3890.00. */
let axisFormat: (x: number) => string = usd;
let axisRegistered = false;
/** Four significant digits, for a tightly zoomed axis. */
function fine(x: number) {
  const a = Math.abs(x);
  const [d, suffix] = a >= 1e9 ? [1e9, "B"] : a >= 1e6 ? [1e6, "M"] : a >= 1e3 ? [1e3, "K"] : [1, ""];
  const body = (x / d).toPrecision(4);
  return axisFormat(1).includes("SOL") ? body + suffix + " SOL" : "$" + body + suffix;
}
function ensureAxis() {
  if (axisRegistered) return;
  axisRegistered = true;
  registerYAxis({
    name: "mx",
    createTicks: ({ defaultTicks }) => {
      // Neighbouring ticks must read differently: add digits until they do
      // ($2.85K and $2.90K instead of $2.8K twice).
      const texts = defaultTicks.map((t) => axisFormat(Number(t.value)));
      const clash = texts.some((x, i) => i > 0 && x === texts[i - 1]);
      return defaultTicks.map((t, i) => ({ ...t, text: clash ? fine(Number(t.value)) : texts[i] }));
    },
  });
}

function aggregate(base: Candle[], secs: number): Candle[] {
  const out: Candle[] = [];
  for (const c of base) {
    const t = c.t - (c.t % secs);
    const last = out[out.length - 1];
    if (last && last.t === t) {
      last.h = Math.max(last.h, c.h);
      last.l = Math.min(last.l, c.l);
      last.c = c.c;
      last.v += c.v;
    } else out.push({ ...c, t });
  }
  return out;
}

/** Decimals the crosshair label needs to show a few significant digits. */
function precisionFor(v: number) {
  if (!v || !Number.isFinite(v)) return 2;
  return Math.min(14, Math.max(2, Math.ceil(-Math.log10(Math.abs(v))) + 3));
}

export function PriceChart({
  symbol,
  mint,
  book,
  solUsd,
  mcUsd,
  supply,
}: {
  symbol: string;
  mint: string;
  book: BookState;
  solUsd: number | null;
  mcUsd: number | null;
  /** Token supply, to turn market cap into price. */
  supply: number | null;
}) {
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<Chart | null>(null);
  // The same chart as state, for the trader pins layer (it re-renders when the chart is made).
  const [chartObj, setChartObj] = useState<Chart | null>(null);
  // What is on the chart: its series, length, and the candles it was built from (by
  // reference), so an update can tell whether only the newest candles changed.
  const drawn = useRef<{ key: string; len: number; data: KLineData[] }>({ key: "", len: 0, data: [] });
  // The series waiting to be drawn, updates still being added by the chart, and a timer
  // in case one never reports back.
  const queued = useRef<{ data: KLineData[]; key: string } | null>(null);
  const inFlight = useRef(0);
  const stuck = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const drawRef = useRef<() => void>(() => {});
  const [interval, setInterval_] = useState(15);
  const [mode, setMode] = useState<Mode>("mc");
  const [unit, setUnit] = useState<Unit>("usd");
  const [tool, setTool] = useState<string | null>(null);
  const [magnet, setMagnet] = useState(false);
  // Marks: the creator's, smart wallets', whales' trades and sniper exits on the chart.
  const feat = useFeatures();
  const smartSet = useSmartWallets();
  const [marksOn, setMarksOn] = useState(true);
  const showMarks = feat.chart_marks && marksOn;
  // Followed traders (Wallet Monitor, KOLs, Community follows) where they bought and sold.
  const [tradersOn, setTradersOn] = useState(true);
  const pins = useFollowedTrades(mint, tradersOn);
  const [indicators, setIndicators] = useState<string[]>([]);
  const [menu, setMenu] = useState(false);
  const [hover, setHover] = useState<KLineData | null>(null);
  const [samples, setSamples] = useState(0);

  const live = book.status === "live";
  const dex = book.status === "dex";
  const tokenSupply = live ? book.supply : supply;
  const showUnit: Unit = (live || dex) && unit === "sol" && solUsd != null ? "sol" : live && solUsd == null ? "sol" : "usd";
  // DEX history comes in 1 minute candles, so shorter intervals are not offered.
  const minSecs = dex ? book.history.candle_secs : 1;
  const tf = Math.max(interval, minSecs);
  // Pick the interval from how much history the coin has: 1 minute once it covers more
  // than half an hour, else 15 seconds. The history often lands a moment after the first
  // live candles, so this follows it until the user picks an interval themselves.
  const userPicked = useRef("");
  const span = live && book.candles.length >= 2 ? book.candles[book.candles.length - 1].t - book.candles[0].t : 0;
  const auto = span > 30 * 60 ? 60 : 15;
  useEffect(() => {
    if (userPicked.current === mint || !live || span === 0) return;
    setInterval_(auto);
  }, [mint, live, span, auto]);
  const pickInterval = (secs: number) => {
    userPicked.current = mint;
    setInterval_(secs);
  };

  // Fallback sampling when the gateway has no trade book for this token.
  const mcRef = useRef(mcUsd);
  useEffect(() => {
    mcRef.current = mcUsd;
  }, [mcUsd]);
  useEffect(() => {
    if (book.status !== "untracked") return;
    const tick = () => {
      const v = mcRef.current;
      if (v == null) return;
      const list = SAMPLES.get(mint) ?? [];
      const t = Math.floor(Date.now() / 1000);
      const last = list[list.length - 1];
      if (last && last.t === t) last.c = v;
      else list.push({ t, o: last?.c ?? v, h: Math.max(last?.c ?? v, v), l: Math.min(last?.c ?? v, v), c: v, v: 0 });
      if (list.length > 21_600) list.shift();
      SAMPLES.set(mint, list);
      setSamples(list.length);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [book.status, mint]);

  const data: KLineData[] = useMemo(() => {
    let base: Candle[];
    let scale = 1;
    let volScale = 1;
    if (live) {
      // Market cap in SOL.
      base = book.candles;
      if (showUnit === "usd") scale = volScale = solUsd ?? 1;
      if (mode === "price" && tokenSupply) scale /= tokenSupply;
    } else if (dex) {
      // USD price; market cap is price times supply.
      base = book.history.candles;
      if (mode === "mc") scale = tokenSupply ?? 0;
      if (showUnit === "sol" && solUsd) {
        scale /= solUsd;
        volScale = 1 / solUsd;
      }
    } else {
      // Sampled USD market cap.
      base = samples ? (SAMPLES.get(mint) ?? []) : [];
      if (mode === "price" && tokenSupply) scale /= tokenSupply;
    }
    if (!scale) return [];
    return continuous(aggregate(base, tf), tf).map((c) => ({
      timestamp: c.t * 1000,
      open: c.o * scale,
      high: c.h * scale,
      low: c.l * scale,
      close: c.c * scale,
      volume: c.v * volScale,
    }));
  }, [live, dex, book, showUnit, solUsd, samples, mint, mode, tokenSupply, tf]);

  const fmt = useMemo(() => {
    const f = mode === "mc" ? usd : price;
    return showUnit === "usd" ? f : (x: number) => `${f(x).replace("$", "")} SOL`;
  }, [mode, showUnit]);

  // Create the chart once.
  useEffect(() => {
    if (!box.current) return;
    ensureAxis();
    const css = getComputedStyle(document.documentElement);
    const v = (n: string) => css.getPropertyValue(n).trim();
    // Candle colors are brighter than the UI's positive/negative tokens so price
    // action reads at a glance, as on an exchange terminal.
    const up = "#2ee59d";
    const down = "#ff4d5e";
    const muted = v("--mx-muted");
    const hair = "rgba(237,237,237,0.06)";
    const font = "JetBrains Mono, ui-monospace, monospace";
    const c = init(box.current, {
      layout: [
        { type: "candle" as never, options: { id: "candle_pane", axisOptions: { name: "mx" } } },
        { type: "xAxis" as never },
      ],
      styles: {
        grid: { horizontal: { color: hair }, vertical: { color: hair } },
        candle: {
          bar: { upColor: up, downColor: down, noChangeColor: muted, upBorderColor: up, downBorderColor: down, upWickColor: up, downWickColor: down },
          priceMark: {
            // These labels ignore the custom axis format (they would read 26,620.70), so the
            // legend and axis carry the figures instead.
            high: { show: false },
            low: { show: false },
            last: { upColor: up, downColor: down, text: { show: false } },
          },
          tooltip: { showRule: "none" as never },
        },
        indicator: {
          tooltip: { text: { family: font, size: 12, color: muted } },
          // Palette colors only (no purple): cyan, warning, text-2, then muted steps.
          lines: [v("--mx-cyan"), v("--mx-warning"), v("--mx-text-2"), "#6b6b70", "#4a4a4f"].map((color) => ({ color, size: 1 })),
          bars: [{ upColor: "rgba(46,229,157,0.4)", downColor: "rgba(255,77,94,0.4)", noChangeColor: "rgba(133,133,139,0.4)" }],
        },
        xAxis: { axisLine: { color: hair }, tickLine: { color: hair }, tickText: { color: muted, family: font, size: 11 } },
        yAxis: { axisLine: { color: hair }, tickLine: { color: hair }, tickText: { color: muted, family: font, size: 11 } },
        separator: { color: hair },
        crosshair: {
          horizontal: { line: { color: "rgba(237,237,237,0.25)" }, text: { family: font, backgroundColor: v("--mx-surface-3"), borderColor: v("--mx-surface-3") } },
          vertical: { line: { color: "rgba(237,237,237,0.25)" }, text: { family: font, backgroundColor: v("--mx-surface-3"), borderColor: v("--mx-surface-3") } },
        },
        overlay: {
          line: { color: v("--mx-cyan") },
          point: { color: v("--mx-cyan"), borderColor: "rgba(103,232,249,0.35)", activeColor: v("--mx-cyan") },
          text: { family: font },
        },
      },
      customApi: { formatBigNumber: (x) => usd(Number(x)).replace("$", "") },
    });
    if (!c) return;
    c.setOffsetRightDistance(48);
    c.setBarSpace(6);
    c.subscribeAction("onCrosshairChange" as never, (d: unknown) => {
      setHover((d as { kLineData?: KLineData } | undefined)?.kLineData ?? null);
    });
    chart.current = c;
    // Each finished update lets the next waiting series draw.
    c.subscribeAction("onDataReady" as never, () => {
      inFlight.current = Math.max(0, inFlight.current - 1);
      if (inFlight.current === 0) {
        clearTimeout(stuck.current);
        drawRef.current();
      }
    });
    setChartObj(c);
    const onResize = () => c.resize();
    const ro = new ResizeObserver(onResize);
    ro.observe(box.current);
    return () => {
      ro.disconnect();
      dispose(c);
      chart.current = null;
      setChartObj(null);
      drawn.current = { key: "", len: 0, data: [] };
      inFlight.current = 0;
      clearTimeout(stuck.current);
    };
  }, []);

  // Formatting follows the mode and unit.
  useEffect(() => {
    axisFormat = fmt;
    const ref = data[data.length - 1]?.close ?? 0;
    chart.current?.setPriceVolumePrecision(precisionFor(ref), 2);
  }, [fmt, data]);

  // Draw: full reload when the series changes, otherwise only the newest candles.
  // KLineCharts 9 adds data asynchronously (it waits for the indicators, then rescales the
  // y-axis and repaints). Two updates in flight at once, as a busy coin's trades arrive,
  // left the chart painted against a stale axis: the history off screen and the newest
  // candles stretched from top to bottom. So one update runs at a time and the newest
  // series waits for it (onDataReady); series that arrive meanwhile are skipped.
  const drawSeries = useCallback(() => {
    const c = chart.current;
    const next = queued.current;
    if (!c || !next || inFlight.current > 0) return;
    queued.current = null;
    const { data, key } = next;
    const prev = drawn.current;
    // Only the newest candles may differ from what is drawn: a new book from the gateway
    // (history that arrived late, trades filled in behind) can change older candles. A
    // small move of every candle (the SOL price in dollars) is not worth a full redraw.
    const near = (x: number, y: number) => Math.abs(x - y) <= Math.abs(y) * 0.02;
    const same = (p: KLineData | undefined, q: KLineData | undefined) => !!p && !!q && p.timestamp === q.timestamp && near(p.close, q.close) && near(p.high, q.high) && near(p.low, q.low);
    const tailOnly =
      prev.key === key &&
      prev.len > 0 &&
      data.length >= prev.len &&
      data.length - prev.len <= 3 &&
      same(data[0], prev.data[0]) &&
      (prev.len < 2 || same(data[prev.len - 2], prev.data[prev.len - 2])) &&
      same(data[Math.floor(prev.len / 2)], prev.data[Math.floor(prev.len / 2)]);
    drawn.current = { key, len: data.length, data };
    if (!tailOnly) {
      if (data.length === 0) {
        c.clearData();
        return;
      }
      // Spread a short history across most of the width instead of a thin sliver at
      // the right edge; long histories keep a readable minimum candle width.
      const width = box.current?.clientWidth ?? 800;
      // Thin candles always: a young coin's few candles must not turn into bars.
      if (prev.key !== key || prev.len === 0) c.setBarSpace(Math.min(7, Math.max(4, (width * 0.5) / Math.max(1, data.length))));
      inFlight.current = 1;
      c.applyNewData(data);
      if (prev.key !== key || prev.len === 0) c.scrollToRealTime();
    } else {
      const from = Math.max(0, prev.len - 1);
      inFlight.current = data.length - from;
      for (let i = from; i < data.length; i++) c.updateData(data[i]);
    }
    // A safety net: should an update never report back, drawing carries on.
    clearTimeout(stuck.current);
    stuck.current = setTimeout(() => {
      inFlight.current = 0;
      drawRef.current();
    }, 2000);
  }, []);

  useEffect(() => {
    drawRef.current = drawSeries;
  }, [drawSeries]);

  useEffect(() => {
    queued.current = { data, key: `${mint}|${tf}|${mode}|${showUnit}|${book.status}` };
    drawSeries();
  }, [data, mint, tf, mode, showUnit, book.status, drawSeries, chartObj]);

  // Indicators.
  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    for (const n of MAIN_INDICATORS) c.removeIndicator("candle_pane", n);
    for (const n of SUB_INDICATORS) c.removeIndicator(`pane_${n}`, n);
    for (const n of indicators) {
      if ((MAIN_INDICATORS as readonly string[]).includes(n)) c.createIndicator(n, true, { id: "candle_pane" });
      // Volume as plain bars; its moving averages only add noise on short histories.
      else c.createIndicator(n === "VOL" ? { name: "VOL", calcParams: [] } : n, false, { id: `pane_${n}`, height: n === "VOL" ? 96 : 110 });
    }
  }, [indicators]);

  // Marks: creator trades, smart wallets, whale trades and sniper exits, newest 60.
  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    c.removeOverlay({ groupId: "marks" });
    if (!live || !showMarks) return;
    const scale = (showUnit === "usd" ? (solUsd ?? 1) : 1) / (mode === "price" && tokenSupply ? tokenSupply : 1);
    // One mark per candle and kind, the newest 30: a busy coin stays readable.
    const seen = new Set<string>();
    const marks = book.trades
      .filter((t) => t.dev || smartSet.has(t.wallet) || t.whale || (t.sniper && !t.is_buy))
      .filter((t) => {
        const k = `${t.ts - (t.ts % interval)}|${t.dev ? "d" : smartSet.has(t.wallet) ? "s" : t.whale ? "w" : "n"}|${t.is_buy}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, 30);
    for (const t of marks) {
      const kind = t.dev ? MARKS.dev : smartSet.has(t.wallet) ? MARKS.smart : t.whale ? MARKS.whale : MARKS.sniper;
      const color = t.dev || kind === MARKS.smart ? kind.color : t.is_buy ? "#2ee59d" : "#ff4d5e";
      c.createOverlay({
        name: "simpleAnnotation",
        groupId: "marks",
        lock: true,
        points: [{ timestamp: (t.ts - (t.ts % interval)) * 1000, value: t.mc_sol * scale }],
        extendData: `${kind.letter}${t.is_buy ? "B" : "S"}`,
        styles: {
          line: { color, size: 1 },
          polygon: { color },
          text: { color: "#08090a", backgroundColor: color, borderColor: color, size: 9, weight: 600, paddingLeft: 2, paddingRight: 2, paddingTop: 1, paddingBottom: 1, borderRadius: 3 },
        },
      });
    }
  }, [live, book, interval, mode, showUnit, solUsd, tokenSupply, showMarks, smartSet]);

  // Drawing tools.
  const draw = (name: string | null) => {
    setTool(name);
    if (!name || !chart.current) return;
    chart.current.createOverlay({
      name,
      groupId: "drawings",
      mode: (magnet ? "weak_magnet" : "normal") as never,
      onDrawEnd: () => {
        setTool(null);
        return false;
      },
    });
  };

  const screenshot = () => {
    const url = chart.current?.getConvertPictureUrl(true, "png", "#000000");
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = `monexa-${mint.slice(0, 6)}.png`;
    a.click();
  };

  const shown = hover ?? data[data.length - 1] ?? null;
  const change = shown ? ((shown.close - shown.open) / (shown.open || 1)) * 100 : 0;
  const tone = change >= 0 ? "text-positive" : "text-negative";

  return (
    <div ref={root} className="flex h-full flex-col bg-bg">
      {/* Top toolbar */}
      <div className="no-scrollbar flex h-9 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border px-1.5 text-xs">
        {INTERVALS.filter((i) => i.secs >= minSecs).map((i) => (
          <Toggle key={i.secs} on={tf === i.secs} onClick={() => pickInterval(i.secs)}>
            {i.label}
          </Toggle>
        ))}
        <Divider />
        <div className="relative">
          <button
            type="button"
            onClick={() => setMenu((m) => !m)}
            aria-expanded={menu}
            className="flex h-6 items-center gap-1 rounded-md px-2 text-text-2 transition-colors hover:bg-surface-3 hover:text-text"
          >
            Indicators <ChevronDown size={12} strokeWidth={1.5} />
          </button>
        </div>
        {feat.chart_marks && live && (
          <>
            <Divider />
            <span title={`Marks on the chart, B buy and S sell: ${Object.values(MARKS).map((m) => `${m.letter} ${m.label}`).join(", ")}`}>
              <Toggle on={marksOn} onClick={() => setMarksOn((v) => !v)}>
                Marks
              </Toggle>
            </span>
          </>
        )}
        <Divider />
        <span title="Traders you follow (Wallet Monitor, KOLs, Community) where they bought (under the candle) and sold (over it)">
          <Toggle on={tradersOn} onClick={() => setTradersOn((v) => !v)}>
            Traders{pins.length ? ` ${pins.length}` : ""}
          </Toggle>
        </span>
        <Divider />
        <Pair a="MC" b="Price" on={mode === "mc" ? 0 : 1} onChange={(i) => setMode(i === 0 ? "mc" : "price")} />
        {(live || dex) && solUsd != null && (
          <>
            <Divider />
            <Pair a="USD" b="SOL" on={showUnit === "usd" ? 0 : 1} onChange={(i) => setUnit(i === 0 ? "usd" : "sol")} />
          </>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-0.5 pl-3">
          <span className="mr-2 font-mono text-muted">
            {book.status === "untracked"
              ? samples > 0
                ? `Live since opened · ${samples}s`
                : book.empty
                  ? "No trading pool found"
                  : "Finding its pool"
              : book.status === "loading"
                ? "Loading"
                : book.status === "dex"
                  ? `${book.history.pool.name} · history`
                  : book.source !== "curve"
                    ? `${book.pool && !/pumpswap|meteora/i.test(book.pool) ? book.pool : "Pool"} · live`
                    : "bonding curve · live"}
          </span>
          <IconButton label="Screenshot" onClick={screenshot}>
            <Camera size={14} strokeWidth={1.5} />
          </IconButton>
          <IconButton label="Full screen" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : root.current?.requestFullscreen())}>
            <Expand size={14} strokeWidth={1.5} />
          </IconButton>
        </span>
      </div>

      {menu && (
        <div className="flex flex-wrap items-center gap-1 border-b border-border px-2 py-1.5 text-xs">
          {[...MAIN_INDICATORS, ...SUB_INDICATORS].map((n) => (
            <Toggle key={n} on={indicators.includes(n)} onClick={() => setIndicators((l) => (l.includes(n) ? l.filter((x) => x !== n) : [...l, n]))}>
              {n}
            </Toggle>
          ))}
        </div>
      )}

      <div className="flex min-h-0 flex-1 bg-bg">
        {/* Drawing tools */}
        <div className="hidden w-9 shrink-0 flex-col items-center gap-1 border-r border-border py-2 md:flex">
          {TOOLS.map((t) => (
            <IconButton key={t.label} label={t.label} on={tool === t.name} onClick={() => draw(t.name)}>
              <t.icon size={15} strokeWidth={1.5} />
            </IconButton>
          ))}
          <span className="my-1 h-px w-4 bg-border" />
          <IconButton label="Magnet" on={magnet} onClick={() => setMagnet((m) => !m)}>
            <Magnet size={15} strokeWidth={1.5} />
          </IconButton>
          <IconButton label="Remove drawings" onClick={() => chart.current?.removeOverlay({ groupId: "drawings" })}>
            <Trash2 size={15} strokeWidth={1.5} />
          </IconButton>
        </div>

        <div className="relative min-w-0 flex-1">
          {shown && (
            <div className="pointer-events-none absolute top-2 left-2.5 z-10 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px]">
              <span className="flex items-center gap-1.5 font-sans text-xs text-text">
                {symbol || "—"}
                <span className="text-muted">·</span>
                <span className="text-text-2">{INTERVALS.find((i) => i.secs === tf)?.label}</span>
                <span className="text-muted">·</span>
                <span className="text-text-2">{mode === "mc" ? "Market cap" : "Price"} in {showUnit === "usd" ? "USD" : "SOL"}</span>
                {(live || dex) && <span className="h-1.5 w-1.5 rounded-full bg-emerald" title="Live" />}
              </span>
              {(
                [
                  ["O", shown.open],
                  ["H", shown.high],
                  ["L", shown.low],
                  ["C", shown.close],
                ] as const
              ).map(([k, val]) => (
                <span key={k} className="text-muted">
                  {k} <span className={tone}>{fmt(val)}</span>
                </span>
              ))}
              <span className={tone}>
                {change >= 0 ? "+" : ""}
                {change.toFixed(2)}%
              </span>
              <span className="text-muted">
                Vol <span className="text-text-2">{showUnit === "usd" ? usd(shown.volume ?? 0) : `${(shown.volume ?? 0).toFixed(2)} SOL`}</span>
              </span>
            </div>
          )}
          {data.length === 0 &&
            (book.status === "loading" || (book.status === "untracked" && !book.empty) ? (
              <ChartSkeleton label={book.status === "loading" ? "Loading chart" : "Finding this coin's trading pool"} />
            ) : book.status === "untracked" && book.empty ? (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 px-6 text-center">
                <p className="text-sm text-text-2">No trades to chart</p>
                <p className="max-w-sm text-xs text-muted">Kixo found no trading pool for this coin, or it has not traded recently. The chart starts by itself when it does</p>
              </div>
            ) : (
              <p className="absolute inset-0 z-10 flex items-center justify-center text-sm text-muted">Waiting for the first trade</p>
            ))}
          <div ref={box} className="relative h-full w-full" />
          {tradersOn && <TraderPins chart={chartObj} data={data} tf={tf} pins={pins} />}
        </div>
      </div>
    </div>
  );
}

function Divider() {
  return <span className="mx-1.5 h-4 w-px shrink-0 bg-border" />;
}

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`h-6 shrink-0 rounded-md px-1.5 font-mono transition-colors focus-visible:outline-2 focus-visible:outline-emerald ${
        on ? "bg-surface-3 text-text" : "text-muted hover:text-text-2"
      }`}
    >
      {children}
    </button>
  );
}

/** Two-way switch written as "MC / Price", the active side lit. */
function Pair({ a, b, on, onChange }: { a: string; b: string; on: 0 | 1; onChange: (i: 0 | 1) => void }) {
  return (
    <span className="flex shrink-0 items-center font-mono">
      <button type="button" onClick={() => onChange(0)} className={`h-6 px-1 transition-colors ${on === 0 ? "text-emerald" : "text-muted hover:text-text-2"}`}>
        {a}
      </button>
      <span className="text-muted">/</span>
      <button type="button" onClick={() => onChange(1)} className={`h-6 px-1 transition-colors ${on === 1 ? "text-emerald" : "text-muted hover:text-text-2"}`}>
        {b}
      </button>
    </span>
  );
}

function IconButton({ label, on = false, onClick, children }: { label: string; on?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={on}
      onClick={onClick}
      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-emerald ${
        on ? "bg-surface-3 text-emerald" : "text-muted hover:bg-surface-3 hover:text-text"
      }`}
    >
      {children}
    </button>
  );
}
