"use client";
/* The trade page chart on TradingView's Advanced Charts. The library is licensed to Kixo
   and kept out of git (served from /charting_library/, put there by vps-deploy.sh
   --vendor), so this file never imports it: it loads the standalone script at run time and,
   if it is missing or fails, falls back to Kixo's own chart (PriceChart). The data is
   Kixo's own live book: the same candles as PriceChart, aggregated to whichever interval
   TradingView asks for, with every new trade pushed to the open interval at once. */
import { useEffect, useMemo, useRef, useState } from "react";
import { price, usd, type Candle } from "@/lib/gateway";
import { ChartSkeleton } from "@/components/ui/skeleton";
import type { BookState } from "./use-token-book";
import { PriceChart } from "./price-chart";
import { useFeatures } from "@/lib/features";

type Mode = "mc" | "price";
type Unit = "usd" | "sol";
type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number };
// The library's own types live in the (git-ignored) package: kept loose here on purpose.
/* eslint-disable @typescript-eslint/no-explicit-any */
type TvWidget = any;

/** Intervals offered: seconds while the coin has 5-second candles, minutes always. */
const SECONDS = ["5S", "15S"];
const MINUTES = ["1", "5", "15", "60"];
const secsOf = (r: string) => (r.endsWith("S") ? Number(r.slice(0, -1)) : Number(r) * 60);

let loading: Promise<any> | null = null;

/** Runs `fn` once the chart is ready (chartReady() in this library version). */
function ready(w: TvWidget, fn: () => void) {
  if (typeof w.chartReady === "function") void w.chartReady().then(fn);
  else w.onChartReady(fn);
}
function loadLibrary(): Promise<any> {
  const w = window as any;
  if (w.TradingView?.widget) return Promise.resolve(w.TradingView);
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "/charting_library/charting_library.standalone.js";
    s.async = true;
    s.onload = () => (w.TradingView?.widget ? resolve(w.TradingView) : reject(new Error("no widget")));
    s.onerror = () => {
      loading = null;
      reject(new Error("library not found"));
    };
    document.head.appendChild(s);
  });
  return loading;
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

/** The ticker carries what is drawn, so changing it makes TradingView reload the bars. */
const tickerOf = (mint: string, mode: Mode, unit: Unit, min: number) => `${mint}|${mode}|${unit}|${min}`;
function parse(ticker: string) {
  const [mint, mode, unit, min] = ticker.split("|");
  return { mint, mode: mode as Mode, unit: unit as Unit, min: Number(min) || 5 };
}
function formatter(mode: Mode, unit: Unit) {
  const f = mode === "mc" ? usd : price;
  return unit === "usd" ? f : (x: number) => `${f(x).replace("$", "")} SOL`;
}
/** Ticks fine enough for the value: $30K needs cents, a $0.00001 price needs 10 decimals. */
function priceScale(v: number) {
  if (!(v > 0)) return 100;
  return 10 ** Math.min(16, Math.max(2, Math.ceil(-Math.log10(v)) + 5));
}
function cssVar(name: string, fallback: string) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

export function TvChart(props: { symbol: string; mint: string; book: BookState; solUsd: number | null; mcUsd: number | null; supply: number | null }) {
  const { symbol, mint, book, solUsd, supply } = props;
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<TvWidget>(null);
  const [failed, setFailed] = useState(false);
  const [mode, setMode] = useState<Mode>("mc");
  const [unit, setUnit] = useState<Unit>("usd");

  const live = book.status === "live";
  const dex = book.status === "dex";
  const tokenSupply = live ? book.supply : supply;
  const showUnit: Unit = (live || dex) && unit === "sol" && solUsd != null ? "sol" : live && solUsd == null ? "sol" : "usd";

  // What the chart draws, from the live book (market cap in SOL) or the pool history (USD price).
  const src = useMemo(() => {
    let base: Candle[] = [];
    let scale = 1;
    let volScale = 1;
    let min = 60;
    if (live) {
      base = book.candles;
      min = book.candleSecs || 5;
      if (showUnit === "usd") scale = volScale = solUsd ?? 1;
      if (mode === "price" && tokenSupply) scale /= tokenSupply;
    } else if (dex) {
      base = book.history.candles;
      min = book.history.candle_secs || 60;
      if (mode === "mc") scale = tokenSupply ?? 0;
      if (showUnit === "sol" && solUsd) {
        scale /= solUsd;
        volScale = 1 / solUsd;
      }
    }
    return { base, scale, volScale, min };
  }, [live, dex, book, showUnit, solUsd, mode, tokenSupply]);
  const srcRef = useRef(src);
  useEffect(() => {
    srcRef.current = src;
  }, [src]);

  const bars = (secs: number): Bar[] => {
    const s = srcRef.current;
    if (!s.scale) return [];
    const step = Math.max(secs, s.min);
    // Only the intervals that traded: TradingView lays bars side by side, so filling a quiet
    // hour drew 720 flat 5-second bars, a long straight line between the real candles.
    return aggregate(s.base, step).map((c) => ({ time: c.t * 1000, open: c.o * s.scale, high: c.h * s.scale, low: c.l * s.scale, close: c.c * s.scale, volume: c.v * s.volScale }));
  };
  const barsRef = useRef(bars);
  useEffect(() => {
    barsRef.current = bars;
  });

  // Open intervals TradingView listens to: each gets the newest bar as trades arrive.
  const subs = useRef(new Map<string, { secs: number; onTick: (b: Bar) => void; last: number }>());
  const ticker = tickerOf(mint, mode, showUnit, src.min);
  const tickerRef = useRef(ticker);
  const hasData = src.base.length > 0 && src.scale > 0;

  // Create the chart once per coin, as soon as it has data.
  useEffect(() => {
    if (!hasData || widget.current || failed) return;
    let gone = false;
    loadLibrary()
      .then((TV) => {
        if (gone || !box.current) return;
        const secondsOk = srcRef.current.min < 60;
        // Every interval the chart may offer: the live book (5 s candles) often arrives a
        // moment after the pool's minute history, and this list is read only once. Each
        // coin's own list (resolveSymbol) narrows it.
        const resolutions = [...SECONDS, ...MINUTES];
        const first = srcRef.current.base;
        const span = first.length >= 2 ? first[first.length - 1].t - first[0].t : 0;
        const datafeed = {
          onReady: (cb: (c: any) => void) => setTimeout(() => cb({ supported_resolutions: resolutions, supports_marks: false, supports_timescale_marks: false, supports_time: true }), 0),
          searchSymbols: (_q: string, _e: string, _t: string, onResult: (r: any[]) => void) => onResult([]),
          resolveSymbol: (name: string, onResolve: (s: any) => void) => {
            const p = parse(name);
            const all = barsRef.current(60);
            const last = all[all.length - 1]?.close ?? 1;
            setTimeout(
              () =>
                onResolve({
                  name: symbol || p.mint.slice(0, 6),
                  ticker: name,
                  description: `${p.mode === "mc" ? "Market cap" : "Price"} in ${p.unit.toUpperCase()}`,
                  type: "crypto",
                  session: "24x7",
                  timezone: "Etc/UTC",
                  exchange: "Kixo",
                  listed_exchange: "Kixo",
                  format: "price",
                  minmov: 1,
                  pricescale: priceScale(last),
                  has_intraday: true,
                  has_seconds: p.min < 60,
                  seconds_multipliers: p.min < 60 ? ["5", "15"] : undefined,
                  intraday_multipliers: ["1", "5", "15", "60"],
                  supported_resolutions: p.min < 60 ? [...SECONDS, ...MINUTES] : MINUTES,
                  volume_precision: 2,
                  data_status: "streaming",
                }),
              0,
            );
          },
          getBars: (_s: any, resolution: string, period: { from: number; to: number }, onResult: (b: Bar[], m: { noData: boolean }) => void) => {
            const all = barsRef.current(secsOf(resolution));
            const out = all.filter((b) => b.time >= period.from * 1000 && b.time < period.to * 1000);
            onResult(out, { noData: out.length === 0 && (all.length === 0 || all[0].time >= period.from * 1000) });
          },
          subscribeBars: (_s: any, resolution: string, onTick: (b: Bar) => void, uid: string) => {
            subs.current.set(uid, { secs: secsOf(resolution), onTick, last: 0 });
          },
          unsubscribeBars: (uid: string) => {
            subs.current.delete(uid);
          },
        };
        const bg = cssVar("--mx-bg", "#000000");
        const up = cssVar("--mx-positive", "#2ee59d");
        const down = cssVar("--mx-negative", "#ff4d5e");
        widget.current = new TV.widget({
          container: box.current,
          library_path: "/charting_library/",
          locale: "en",
          autosize: true,
          theme: "dark",
          symbol: tickerRef.current,
          interval: !secondsOk || span > 30 * 60 ? "1" : "15S",
          timezone: "Etc/UTC",
          datafeed,
          custom_formatters: {
            priceFormatterFactory: (si: any) => {
              const p = parse(si?.ticker ?? tickerRef.current);
              return { format: formatter(p.mode, p.unit) };
            },
          },
          disabled_features: ["header_symbol_search", "header_compare", "symbol_search_hot_key", "display_market_status", "popup_hints", "header_saveload", "go_to_date"],
          enabled_features: ["seconds_resolution"],
          loading_screen: { backgroundColor: bg, foregroundColor: up },
          toolbar_bg: bg,
          overrides: {
            "paneProperties.background": bg,
            "paneProperties.backgroundType": "solid",
            "paneProperties.vertGridProperties.color": "rgba(255,255,255,0.04)",
            "paneProperties.horzGridProperties.color": "rgba(255,255,255,0.04)",
            "scalesProperties.textColor": "#8b8b93",
            "mainSeriesProperties.candleStyle.upColor": up,
            "mainSeriesProperties.candleStyle.downColor": down,
            "mainSeriesProperties.candleStyle.borderUpColor": up,
            "mainSeriesProperties.candleStyle.borderDownColor": down,
            "mainSeriesProperties.candleStyle.wickUpColor": up,
            "mainSeriesProperties.candleStyle.wickDownColor": down,
          },
        });
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
    };
  }, [hasData, failed, symbol]);

  // Remove the chart when the page leaves this coin.
  useEffect(() => {
    const subsNow = subs.current;
    return () => {
      try {
        widget.current?.remove();
      } catch {
        // already gone
      }
      widget.current = null;
      subsNow.clear();
    };
  }, [mint]);

  // MC / Price or USD / SOL changed, or the live book replaced the minute history: load the
  // series again under its new ticker. A young coin whose 5 s candles just arrived moves to
  // 15 seconds, as it would have opened with them.
  useEffect(() => {
    const before = parse(tickerRef.current);
    tickerRef.current = ticker;
    const w = widget.current;
    if (!w) return;
    const now = parse(ticker);
    const base = srcRef.current.base;
    const young = base.length < 2 || base[base.length - 1].t - base[0].t <= 30 * 60;
    try {
      ready(w, () => {
        const chart = w.activeChart();
        const done = chart.setSymbol(ticker);
        if (before.min >= 60 && now.min < 60 && young) Promise.resolve(done).then(() => chart.setResolution("15S"));
      });
    } catch {
      // not ready yet: it starts with the current ticker
    }
  }, [ticker]);

  // Each change of the book: the newest bar to every open interval; a book that changed
  // further back (history arrived, a restart) is reloaded whole.
  const firstT = useRef<number | null>(null);
  useEffect(() => {
    const w = widget.current;
    const head = src.base[0]?.t ?? null;
    if (w && firstT.current != null && head !== firstT.current) {
      try {
        ready(w, () => w.activeChart().resetData());
      } catch {
        // not ready yet
      }
    }
    firstT.current = head;
    for (const sub of subs.current.values()) {
      const all = barsRef.current(sub.secs);
      const last = all[all.length - 1];
      if (last && last.time >= sub.last) {
        sub.onTick(last);
        sub.last = last.time;
      }
    }
  }, [src]);

  // No pool or no library: Kixo's own chart (it also handles coins with no trades).
  if (failed || book.status === "untracked") return <PriceChart {...props} />;

  return (
    <div className="flex h-full flex-col bg-bg">
      <div className="no-scrollbar flex h-9 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border px-1.5 text-xs">
        <Pair a="MC" b="Price" on={mode === "mc" ? 0 : 1} onChange={(i) => setMode(i === 0 ? "mc" : "price")} />
        {(live || dex) && solUsd != null && (
          <>
            <span className="mx-1.5 h-4 w-px shrink-0 bg-border" />
            <Pair a="USD" b="SOL" on={showUnit === "usd" ? 0 : 1} onChange={(i) => setUnit(i === 0 ? "usd" : "sol")} />
          </>
        )}
        <span className="ml-auto pl-3 font-mono text-muted">
          {book.status === "loading" ? "Loading" : dex ? `${book.history.pool.name} · history` : live && book.source !== "curve" ? "Pool · live" : "bonding curve · live"}
        </span>
        {/* Required by the TradingView license: a visible text link to tradingview.com. */}
        <a href="https://www.tradingview.com/" target="_blank" rel="noopener" className="ml-3 shrink-0 text-muted transition-colors hover:text-text-2 hover:underline">
          Charts powered by TradingView
        </a>
      </div>
      <div className="relative min-h-0 flex-1">
        {!hasData && <ChartSkeleton label={book.status === "loading" ? "Loading chart" : "Waiting for the first trade"} />}
        <div ref={box} className="h-full w-full" />
      </div>
    </div>
  );
}

/** The trade page chart: TradingView's when the admin switch "tv_chart" is on, else Kixo's own. */
export function TradeChart(props: { symbol: string; mint: string; book: BookState; solUsd: number | null; mcUsd: number | null; supply: number | null }) {
  const f = useFeatures();
  return f.tv_chart ? <TvChart key={props.mint} {...props} /> : <PriceChart {...props} />;
}

/** Two-way switch written as "MC / Price", the active side lit. */
function Pair({ a, b, on, onChange }: { a: string; b: string; on: 0 | 1; onChange: (i: 0 | 1) => void }) {
  return (
    <span className="flex shrink-0 items-center font-mono">
      <button type="button" onClick={() => onChange(0)} aria-pressed={on === 0} className={`h-6 rounded-md px-1.5 transition-colors ${on === 0 ? "text-emerald" : "text-muted hover:text-text-2"}`}>
        {a}
      </button>
      <span className="text-muted">/</span>
      <button type="button" onClick={() => onChange(1)} aria-pressed={on === 1} className={`h-6 rounded-md px-1.5 transition-colors ${on === 1 ? "text-emerald" : "text-muted hover:text-text-2"}`}>
        {b}
      </button>
    </span>
  );
}
