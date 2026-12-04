"use client";
/* Trade Replay: the coin's chart plays back with the trade's buys and sells, and the
   moments Kixo AI called the coin (the 30-second read and the 2-minute score) as dashed
   lines, so a replay shows what the AI said before the price moved. Drawn on a canvas so
   the same frames can be shared as a video later. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Pause, Play, RotateCcw, X } from "lucide-react";
import { TokenLogo } from "@/components/token/token-bits";
import { callWord, closeReplay, fetchReplay, useReplay, type AiCall, type Candle, type ReplayData, type ReplayMark, type ReplaySpec } from "@/lib/replay";
import { useFeatures } from "@/lib/features";

/** A replay lasts this long at 1x, however long the trade was. */
const BASE_MS = 20_000;
const SPEEDS = [1, 2, 4] as const;
const MAX_BARS = 240;
const C = { text: "#f7f7f8", text2: "#b8b8bf", muted: "#8b8b93", grid: "rgba(255,255,255,0.06)", pos: "#2ee59d", neg: "#ff4d5e", warn: "#ffb547", cyan: "#4fe3ff" };
const TONE = { bad: C.neg, warn: C.warn, good: C.pos, calm: C.text2 } as const;

export function ReplayHost() {
  const spec = useReplay();
  const on = useFeatures().replay;
  if (!spec || !on) return null;
  return <TradeReplay key={`${spec.mint}${spec.marks[0]?.ts ?? "coin"}`} spec={spec} />;
}

type Event = { t: number; kind: "early" | "score" | "buy" | "sell" | "peak" | "low" | "dev" | "big"; text: string; sub?: string; color: string; buy?: boolean };
type Model = { bars: { t: number; c: number }[]; t0: number; t1: number; ref: number; lo: number; hi: number; events: Event[]; firstBuy: number; aiLead: string | null };

function TradeReplay({ spec }: { spec: ReplaySpec }) {
  const [data, setData] = useState<ReplayData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [p, setP] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);

  useEffect(() => {
    let live = true;
    fetchReplay(spec.mint)
      .then((d) => live && (setData(d), setPlaying(true)))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [spec.mint]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && closeReplay();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  const model = useMemo(() => (data ? build(data, spec.marks) : null), [data, spec.marks]);

  // Playback: progress 0..1 over BASE_MS / speed.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = now - last;
      last = now;
      setP((x) => {
        const n = Math.min(1, x + (dt * speed) / BASE_MS);
        if (n >= 1) setPlaying(false);
        return n;
      });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed]);

  const toggle = useCallback(() => {
    if (p >= 1) setP(0);
    setPlaying((v) => !v);
  }, [p]);

  const result = summary(spec.marks);
  const now = model ? model.t0 + (model.t1 - model.t0) * p : 0;

  return (
    <div role="dialog" aria-modal="true" aria-label={`Replay of ${spec.symbol}`} className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 px-4 py-10" onClick={closeReplay}>
      <div className="w-full max-w-3xl rounded-2xl border border-border bg-surface" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-3 border-b border-border px-5 py-3.5">
          <TokenLogo src={spec.image ?? null} symbol={spec.symbol} size={28} />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-medium text-text">{spec.symbol || spec.mint.slice(0, 6)} replay</h2>
            <p className="text-xs text-muted">{spec.who}</p>
          </div>
          {result && (
            <span className={`ml-auto font-mono text-sm tabular-nums ${result.pnl >= 0 ? "text-positive" : "text-negative"}`}>
              {result.label}
            </span>
          )}
          <button type="button" onClick={closeReplay} aria-label="Close" className={`${result ? "" : "ml-auto "}flex size-8 items-center justify-center rounded-lg text-text-2 transition-colors hover:bg-surface-3 hover:text-text`}>
            <X size={16} strokeWidth={1.5} />
          </button>
        </header>

        <div className="px-5 pt-4">
          {error ? (
            <p className="flex h-[300px] items-center justify-center text-sm text-text-2">{error}</p>
          ) : !model ? (
            <p className="flex h-[300px] items-center justify-center gap-2 text-sm text-text-2">
              <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
              Loading the chart
            </p>
          ) : model.bars.length < 2 ? (
            <p className="flex h-[300px] items-center justify-center text-sm text-text-2">This coin&apos;s chart for that time is no longer kept</p>
          ) : (
            <ReplayCanvas model={model} p={p} />
          )}
        </div>

        {model && model.bars.length >= 2 && (
          <>
            <div className="flex items-center gap-3 px-5 py-3">
              <button type="button" onClick={toggle} aria-label={playing ? "Pause" : "Play"} className="flex size-9 items-center justify-center rounded-lg bg-text text-bg transition-opacity hover:opacity-90">
                {playing ? <Pause size={16} strokeWidth={1.75} /> : p >= 1 ? <RotateCcw size={16} strokeWidth={1.75} /> : <Play size={16} strokeWidth={1.75} />}
              </button>
              <input
                type="range"
                min={0}
                max={1000}
                value={Math.round(p * 1000)}
                onChange={(e) => {
                  setPlaying(false);
                  setP(Number(e.target.value) / 1000);
                }}
                aria-label="Position in the replay"
                className="h-1 flex-1 cursor-pointer accent-emerald"
              />
              <span className="w-24 text-right font-mono text-xs tabular-nums text-text-2">{clock(now - model.firstBuy)}</span>
              <div className="flex rounded-lg border border-border p-0.5" role="group" aria-label="Speed">
                {SPEEDS.map((s) => (
                  <button key={s} type="button" onClick={() => setSpeed(s)} aria-pressed={speed === s} className={`h-7 w-9 rounded-md font-mono text-xs transition-colors ${speed === s ? "bg-surface-3 text-text" : "text-text-2 hover:text-text"}`}>
                    {s}x
                  </button>
                ))}
              </div>
            </div>
            <Timeline model={model} now={now} />
          </>
        )}
      </div>
    </div>
  );
}

function Timeline({ model, now }: { model: Model; now: number }) {
  return (
    <div className="border-t border-border px-5 py-3">
      {model.aiLead && <p className="mb-2 text-sm text-text">{model.aiLead}</p>}
      <ol className="max-h-56 space-y-1.5 overflow-y-auto">
        {model.events.map((e, i) => {
          const seen = now >= e.t;
          return (
            <li key={i} className={`flex items-baseline gap-3 text-sm transition-opacity duration-300 ${seen ? "opacity-100" : "opacity-35"}`}>
              <span className="w-14 shrink-0 text-right font-mono text-xs tabular-nums text-muted">{clock(e.t - model.firstBuy)}</span>
              <span className="size-2 shrink-0 translate-y-[-1px] rounded-full" style={{ background: e.color }} aria-hidden="true" />
              <span className="min-w-0 text-text">
                {e.text}
                {e.sub && <span className="text-text-2"> · {e.sub}</span>}
              </span>
            </li>
          );
        })}
      </ol>
      {!model.events.some((e) => e.kind === "early" || e.kind === "score") && (
        <p className="mt-2 text-xs text-muted">Kixo AI has no call on this coin here: it judges new launches in their first 2 minutes and keeps its calls for 2 days</p>
      )}
    </div>
  );
}

/* ---------------- Model: what the replay shows ---------------- */

function build(d: ReplayData, marks: ReplayMark[]): Model {
  return marks.length ? buildTrade(d, marks) : buildCoin(d);
}

function aiCalls(d: ReplayData): [AiCall, "early" | "score"][] {
  const calls: [AiCall, "early" | "score"][] = [];
  if (d.ai?.early) calls.push([d.ai.early, "early"]);
  if (d.ai?.score) calls.push([d.ai.score, "score"]);
  return calls;
}

function callEvent(c: AiCall, kind: "early" | "score"): Event {
  const w = callWord(c);
  return {
    t: c.at,
    kind,
    text: kind === "early" ? `Kixo AI 30-second read: ${w.word}` : `Kixo AI 2-minute score: ${w.word}`,
    sub: w.tone === "good" ? `${pctOf(c.pump)} chance to 2x` : `${pctOf(c.dump)} crash chance`,
    color: TONE[w.tone],
  };
}

/** Chart points from t0 to t1: the price before t0 starts it, the last price carries on to
 *  t1 (candles exist only where the coin traded). */
function barsOf(candles: Candle[], t0: number, t1: number) {
  const before = candles.filter((c) => c.t < t0).pop();
  const inside = bucket(
    candles.filter((c) => c.t >= t0 && c.t <= t1),
    t0,
    t1,
  );
  const bars = [...(before ? [{ t: t0, c: before.c }] : []), ...inside];
  if (bars.length && bars[bars.length - 1].t < t1) bars.push({ t: t1, c: bars[bars.length - 1].c });
  return bars;
}

function range(bars: { c: number }[]) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const b of bars) {
    lo = Math.min(lo, b.c);
    hi = Math.max(hi, b.c);
  }
  return { lo, hi };
}

/** A coin's story from launch (or the oldest chart Kixo has) to now: Kixo AI's calls, the
 *  dev's trades, the biggest buys and sells, the top and the fall from it. */
function buildCoin(d: ReplayData): Model {
  const candles = [...d.candles].sort((a, b) => a.t - b.t);
  const nowS = Date.now() / 1000;
  const first = candles[0]?.t ?? nowS - 60;
  const zero = d.launched && d.launched >= first - 600 ? d.launched : first;
  const t0 = Math.min(zero, first) - 5;
  const t1 = Math.max(nowS, t0 + 60);
  const bars = barsOf(candles, t0, t1);
  const ref = bars.find((b) => b.t >= zero)?.c || bars[0]?.c || 1;
  const { lo, hi } = range(bars);
  const at = (t: number) => priceAt(bars, t);
  const fromLaunch = (t: number) => {
    const v = ref > 0 ? (at(t) / ref - 1) * 100 : 0;
    return v >= 1000 ? `${Math.round(1 + v / 100)}x from launch` : `${v >= 0 ? "+" : ""}${Math.round(v)}% from launch`;
  };

  const near = aiCalls(d).filter(([c]) => c.at >= t0);
  const events: Event[] = near.map(([c, k]) => callEvent(c, k));

  // The dev: each buy, and their sells together (one line per burst of selling).
  const moments = (d.moments ?? []).filter((m) => m.ts >= t0);
  const dev = moments.filter((m) => m.dev);
  let burst: { t: number; sol: number; n: number } | null = null;
  const flush = () => {
    if (burst) events.push({ t: burst.t, kind: "dev", text: `Dev sold ${sol(burst.sol)}`, sub: fromLaunch(burst.t), color: C.warn, buy: false });
    burst = null;
  };
  for (const m of dev) {
    if (m.buy) {
      flush();
      events.push({ t: m.ts, kind: "dev", text: `Dev bought ${sol(m.sol)}`, color: C.warn, buy: true });
    } else if (burst && m.ts - burst.t <= 60) {
      burst.sol += m.sol;
      burst.n++;
    } else {
      flush();
      burst = { t: m.ts, sol: m.sol, n: 1 };
    }
  }
  flush();
  if (d.dev && d.dev.sold_share >= 0.95 && d.dev.sold_sol > 0) {
    const last = events.filter((e) => e.kind === "dev" && e.buy === false).pop();
    if (last) last.sub = `${fromLaunch(last.t)} · the dev has now sold everything`;
  }

  // The biggest trades by others (at most 6).
  const big = moments
    .filter((m) => !m.dev)
    .sort((a, b) => b.sol - a.sol)
    .slice(0, 6);
  for (const m of big) events.push({ t: m.ts, kind: "big", text: `${m.buy ? "Big buy" : "Big sell"} ${sol(m.sol)}`, sub: fromLaunch(m.ts), color: m.buy ? C.pos : C.neg, buy: m.buy });

  // The top, and the fall from it.
  const top = bars.filter((b) => b.t >= zero).reduce<{ t: number; c: number } | null>((a, b) => (!a || b.c > a.c ? b : a), null);
  if (top && top.c / ref > 1.1) {
    events.push({ t: top.t, kind: "peak", text: `Top: ${fromLaunch(top.t)}`, color: C.cyan });
    const after = bars.filter((b) => b.t > top.t);
    const low = after.reduce<{ t: number; c: number } | null>((a, b) => (!a || b.c < a.c ? b : a), null);
    if (low && low.c / top.c < 0.5) events.push({ t: low.t, kind: "low", text: `Fell ${Math.round((1 - low.c / top.c) * 100)}% from the top`, sub: fromLaunch(low.t), color: C.neg });
  }
  events.sort((a, b) => a.t - b.t);
  return { bars, t0, t1, ref, lo, hi, events, firstBuy: zero, aiLead: lead(near, zero, bars, "launch") };
}

function buildTrade(d: ReplayData, marks: ReplayMark[]): Model {
  const ms = [...marks].sort((a, b) => a.ts - b.ts);
  const firstBuy = (ms.find((m) => m.side === "buy") ?? ms[0]).ts;
  const lastMark = ms[ms.length - 1].ts;
  const open = !ms.some((m) => m.side === "sell");
  const candles = [...d.candles].sort((a, b) => a.t - b.t);
  const nowS = Date.now() / 1000;

  // AI calls close enough to the trade to belong in its story (up to an hour before).
  const near = aiCalls(d).filter(([c]) => c.at >= firstBuy - 3600 && c.at <= nowS);

  let t0 = Math.min(firstBuy, ...near.map(([c]) => c.at));
  // A coin launched shortly before the trade starts at its launch.
  if (d.launched && d.launched < t0 && t0 - d.launched <= 600) t0 = d.launched;
  let t1 = open ? nowS : Math.max(lastMark, ...near.map(([c]) => c.at));
  const pad = Math.max(30, (t1 - t0) * 0.12);
  t0 -= pad;
  t1 = Math.min(nowS, t1 + pad);
  if (t1 <= t0) t1 = t0 + 60;

  const bars = barsOf(candles, t0, t1);
  const at = (t: number) => priceAt(bars, t);
  const ref = at(firstBuy) || bars[0]?.c || 1;
  const { lo, hi } = range(bars);

  const events: Event[] = near.map(([c, k]) => callEvent(c, k));
  for (const m of ms) {
    const move = ref > 0 ? (at(m.ts) / ref - 1) * 100 : 0;
    if (m.side === "buy") events.push({ t: m.ts, kind: "buy", text: m.usd != null ? `Bought ${usd(m.usd)}` : "Bought", color: C.pos });
    else {
      const r = m.realized != null ? `${m.realized >= 0 ? "+" : "-"}${usd(Math.abs(m.realized))}` : m.realizedPct != null ? `${m.realizedPct >= 0 ? "+" : ""}${m.realizedPct}%` : `${move >= 0 ? "+" : ""}${move.toFixed(0)}% from the first buy`;
      events.push({ t: m.ts, kind: "sell", text: m.usd != null ? `Sold ${usd(m.usd)}` : "Sold", sub: r, color: C.neg });
    }
  }
  // The highest point while the trade was open.
  const held = bars.filter((b) => b.t >= firstBuy && b.t <= (open ? t1 : lastMark));
  const top = held.reduce<{ t: number; c: number } | null>((a, b) => (!a || b.c > a.c ? b : a), null);
  if (top && ref > 0 && top.c / ref - 1 > 0.05) events.push({ t: top.t, kind: "peak", text: `Highest point: +${Math.round((top.c / ref - 1) * 100)}% from the first buy`, color: C.cyan });
  events.sort((a, b) => a.t - b.t);

  return { bars, t0, t1, ref, lo, hi, events, firstBuy, aiLead: lead(near, firstBuy, bars, "first buy") };
}

/** One plain sentence on what Kixo AI said before the price moved, when it called it. */
function lead(near: [AiCall, "early" | "score"][], firstBuy: number, bars: { t: number; c: number }[], zero: "first buy" | "launch"): string | null {
  const first = [...near].sort((a, b) => a[0].at - b[0].at)[0];
  if (!first) return null;
  const [c] = first;
  const w = callWord(c);
  const after = bars.filter((b) => b.t >= c.at);
  if (!after.length) return null;
  const p0 = priceAt(bars, c.at);
  const low = Math.min(...after.map((b) => b.c));
  const high = Math.max(...after.map((b) => b.c));
  const when = c.at <= firstBuy ? `${span(firstBuy - c.at)} before the ${zero}` : `${span(c.at - firstBuy)} after the ${zero}`;
  if (w.tone === "bad" || w.tone === "warn") {
    const fell = p0 > 0 ? Math.round((1 - low / p0) * 100) : 0;
    return fell >= 30 ? `Kixo AI called ${w.word} ${when}. The price then fell ${fell}%.` : `Kixo AI called ${w.word} ${when}.`;
  }
  if (w.tone === "good") {
    const rose = p0 > 0 ? Math.round((high / p0 - 1) * 100) : 0;
    return rose >= 30 ? `Kixo AI called Good odds ${when}. The price then rose ${rose}%.` : `Kixo AI called Good odds ${when}.`;
  }
  return null;
}

function bucket(cs: Candle[], t0: number, t1: number) {
  if (cs.length <= MAX_BARS) return cs.map((c) => ({ t: c.t, c: c.c }));
  const w = (t1 - t0) / MAX_BARS;
  const out: { t: number; c: number }[] = [];
  let k = -1;
  for (const c of cs) {
    const i = Math.max(0, Math.floor((c.t - t0) / w));
    if (i !== k) {
      out.push({ t: c.t, c: c.c });
      k = i;
    } else out[out.length - 1] = { t: c.t, c: c.c };
  }
  return out;
}

function priceAt(bars: { t: number; c: number }[], t: number) {
  let v = bars[0]?.c ?? 0;
  for (const b of bars) {
    if (b.t > t) break;
    v = b.c;
  }
  return v;
}

/* ---------------- Drawing ---------------- */

function ReplayCanvas({ model, p }: { model: Model; p: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);

  useEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const cv = ref.current;
    if (!cv || !w) return;
    const h = 300;
    const dpr = window.devicePixelRatio || 1;
    cv.width = w * dpr;
    cv.height = h * dpr;
    const g = cv.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw(g, w, h, model, p);
  }, [model, p, w]);

  return <canvas ref={ref} style={{ width: "100%", height: 300 }} aria-label="Replay chart" role="img" />;
}

function draw(g: CanvasRenderingContext2D, w: number, h: number, m: Model, p: number) {
  const padL = 4;
  const padR = 52;
  const padT = 28;
  const padB = 12;
  const now = m.t0 + (m.t1 - m.t0) * p;
  const pct = (v: number) => (v / m.ref - 1) * 100;
  // Memecoins move 10x and more: past 4x between low and high the scale is logarithmic,
  // so the part around the trade stays readable.
  const loP = Math.min(m.lo, m.ref);
  const hiP = Math.max(m.hi, m.ref);
  const log = loP > 0 && hiP / loP > 4;
  const k = (v: number) => (log ? Math.log(Math.max(v, loP)) : v);
  const kLo = k(loP);
  const kRange = k(hiP) - kLo || 1;
  const X = (t: number) => padL + ((t - m.t0) / (m.t1 - m.t0)) * (w - padL - padR);
  const Y = (v: number) => padT + (1 - (k(v) - kLo) / kRange) * (h - padT - padB);
  g.clearRect(0, 0, w, h);

  // Grid and % labels.
  g.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
  g.textBaseline = "middle";
  for (let i = 0; i <= 4; i++) {
    const kv = kLo + (kRange * i) / 4;
    const v = pct(log ? Math.exp(kv) : kv);
    const y = padT + (1 - i / 4) * (h - padT - padB);
    g.strokeStyle = C.grid;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(padL, y);
    g.lineTo(w - padR, y);
    g.stroke();
    g.fillStyle = C.muted;
    g.fillText(axis(v), w - padR + 8, y);
  }
  // The first buy's price.
  const y0 = Y(m.ref);
  g.setLineDash([2, 4]);
  g.strokeStyle = "rgba(255,255,255,0.22)";
  g.beginPath();
  g.moveTo(padL, y0);
  g.lineTo(w - padR, y0);
  g.stroke();
  g.setLineDash([]);

  // Kixo AI's calls: dashed lines with a label, once the playhead reaches them.
  for (const e of m.events) {
    if ((e.kind !== "early" && e.kind !== "score") || e.t > now) continue;
    const x = X(e.t);
    g.setLineDash([4, 4]);
    g.strokeStyle = e.color;
    g.globalAlpha = 0.7;
    g.beginPath();
    g.moveTo(x, padT - 6);
    g.lineTo(x, h - padB);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
    const label = `AI ${e.kind === "early" ? "30s" : "2m"} · ${e.text.split(": ")[1]}`;
    g.font = "500 11px ui-sans-serif, system-ui, sans-serif";
    const tw = g.measureText(label).width + 12;
    const lx = Math.min(Math.max(padL, x - tw / 2), w - padR - tw);
    g.fillStyle = "#131315";
    g.strokeStyle = e.color;
    g.beginPath();
    g.roundRect(lx, 2, tw, 18, 5);
    g.fill();
    g.stroke();
    g.fillStyle = e.color;
    g.fillText(label, lx + 6, 11);
  }

  // The price so far.
  const shown = m.bars.filter((b) => b.t <= now);
  if (shown.length) {
    const last = shown[shown.length - 1];
    const up = last.c >= m.ref;
    const grad = g.createLinearGradient(0, padT, 0, h - padB);
    grad.addColorStop(0, up ? "rgba(46,229,157,0.14)" : "rgba(255,77,94,0.12)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.beginPath();
    shown.forEach((b, i) => (i ? g.lineTo(X(b.t), Y(b.c)) : g.moveTo(X(b.t), Y(b.c))));
    g.lineTo(X(last.t), h - padB);
    g.lineTo(X(shown[0].t), h - padB);
    g.closePath();
    g.fillStyle = grad;
    g.fill();
    g.beginPath();
    shown.forEach((b, i) => (i ? g.lineTo(X(b.t), Y(b.c)) : g.moveTo(X(b.t), Y(b.c))));
    g.strokeStyle = C.text;
    g.lineWidth = 1.5;
    g.lineJoin = "round";
    g.stroke();
    // Playhead.
    g.fillStyle = up ? C.pos : C.neg;
    g.beginPath();
    g.arc(X(last.t), Y(last.c), 3.5, 0, Math.PI * 2);
    g.fill();
    g.font = "500 11px ui-monospace, SFMono-Regular, Menlo, monospace";
    g.fillStyle = up ? C.pos : C.neg;
    const mv = pct(last.c);
    const txt = mv >= 1000 ? axis(mv) : `${mv >= 0 ? "+" : ""}${mv.toFixed(mv > -10 && mv < 10 ? 1 : 0)}%`;
    g.fillText(txt, Math.min(X(last.t) + 8, w - padR - g.measureText(txt).width - 2), Math.max(padT + 6, Y(last.c) - 12));
  }

  // The dev's trades (amber D) and the biggest trades (small dots).
  for (const e of m.events) {
    if ((e.kind !== "dev" && e.kind !== "big") || e.t > now) continue;
    const x = X(e.t);
    const y = Y(priceAt(m.bars, e.t));
    const r = e.kind === "dev" ? 6.5 : 4.5;
    g.fillStyle = e.color;
    g.strokeStyle = "#0a0a0b";
    g.lineWidth = 2;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    if (e.kind === "dev") {
      g.fillStyle = "#0a0a0b";
      g.font = "600 9px ui-sans-serif, system-ui, sans-serif";
      g.textAlign = "center";
      g.fillText("D", x, y + 0.5);
      g.textAlign = "start";
    }
  }
  // Buys and sells.
  for (const e of m.events) {
    if ((e.kind !== "buy" && e.kind !== "sell") || e.t > now) continue;
    const x = X(e.t);
    const y = Y(priceAt(m.bars, e.t));
    g.fillStyle = e.color;
    g.strokeStyle = "#0a0a0b";
    g.lineWidth = 2;
    g.beginPath();
    g.arc(x, y, 7, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = "#0a0a0b";
    g.font = "600 9px ui-sans-serif, system-ui, sans-serif";
    g.textAlign = "center";
    g.fillText(e.kind === "buy" ? "B" : "S", x, y + 0.5);
    g.textAlign = "start";
  }
}

/* ---------------- Words and numbers ---------------- */

/** A move from the first buy: "+45%", "-80%", and "12x" once it is past +1000%. */
function axis(v: number) {
  if (v >= 1000) return `${Math.round(1 + v / 100)}x`;
  return `${v >= 0 ? "+" : ""}${Math.round(v)}%`;
}

function summary(marks: ReplayMark[]) {
  const sells = marks.filter((m) => m.side === "sell");
  if (!sells.length) return null;
  if (sells.every((s) => s.realized != null)) {
    const pnl = sells.reduce((a, s) => a + (s.realized ?? 0), 0);
    const cost = marks.filter((m) => m.side === "buy").reduce((a, m) => a + (m.usd ?? 0), 0);
    const pc = cost > 0 ? ` (${pnl >= 0 ? "+" : ""}${Math.round((pnl / cost) * 100)}%)` : "";
    return { pnl, label: `${pnl >= 0 ? "+" : "-"}${usd(Math.abs(pnl))}${pc}` };
  }
  const last = sells[sells.length - 1];
  if (last.realizedPct != null) return { pnl: last.realizedPct, label: `${last.realizedPct >= 0 ? "+" : ""}${last.realizedPct}%` };
  return null;
}

function sol(v: number) {
  return `${v >= 10 ? v.toFixed(0) : v.toFixed(1)} SOL`;
}

function usd(v: number) {
  return `$${v >= 1000 ? Math.round(v).toLocaleString("en-US") : v.toFixed(2)}`;
}

function pctOf(x: number) {
  return x < 0.01 ? "<1%" : x > 0.99 ? ">99%" : `${Math.round(x * 100)}%`;
}

function span(s: number) {
  s = Math.round(Math.abs(s));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

/** Time from the first buy: "-1:30" before it, "+4:05" after. */
function clock(s: number) {
  const sign = s < 0 ? "-" : "+";
  s = Math.round(Math.abs(s));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${sign}${h}:${String(m).padStart(2, "0")}:${sec}` : `${sign}${m}:${sec}`;
}
