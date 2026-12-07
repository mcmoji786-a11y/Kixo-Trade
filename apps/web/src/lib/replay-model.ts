/* Replay model (shared by the player, the share page and its preview picture): what a
   trade or coin replay shows, worked out from the gateway's replay data. No browser code. */
import type { AiCall, Candle, ReplayData, ReplayMark } from "./replay";

export const MAX_BARS = 240;
export const C = { text: "#f7f7f8", text2: "#b8b8bf", muted: "#8b8b93", grid: "rgba(255,255,255,0.06)", pos: "#2ee59d", neg: "#ff4d5e", warn: "#ffb547", cyan: "#4fe3ff" };
export const TONE = { bad: C.neg, warn: C.warn, good: C.pos, calm: C.text2 } as const;

export type Event = { t: number; kind: "early" | "score" | "buy" | "sell" | "peak" | "low" | "dev" | "big"; text: string; sub?: string; color: string; buy?: boolean };
export type Model = {
  bars: { t: number; c: number }[];
  t0: number;
  t1: number;
  ref: number;
  lo: number;
  hi: number;
  events: Event[];
  firstBuy: number;
  aiLead: string | null;
  /** The raw candles in the window (and the one before it), for candlesticks. */
  candles: Candle[];
  /** Market cap in USD per chart unit, when the chart is a market cap in SOL. */
  usdPer: number | null;
  /** The coin's full name and picture, when known. */
  name?: string;
  image?: string | null;
};

/** The window's candles (with the last one before it, the starting price). */
function windowCandles(cs: Candle[], t0: number, t1: number) {
  const before = cs.filter((c) => c.t < t0).pop();
  return [...(before ? [before] : []), ...cs.filter((c) => c.t >= t0 && c.t <= t1)];
}

function usdPer(d: ReplayData) {
  if (d.unit === "mcap_sol") return d.sol_usd ?? null;
  // The pool's USD price: pump.fun coins all have 1,000,000,000 tokens, so price x 1B is
  // their market cap. Other coins stay in % (their supply is not known here).
  if (d.unit === "usd" && d.mint.endsWith("pump")) return 1e9;
  return null;
}

/** Kixo AI's call in plain words (same lines as the chip: lib/ai-risk.ts verdict). */
export function callWord(c: AiCall): { word: string; tone: "bad" | "warn" | "good" | "calm" } {
  if (c.dump >= 0.4) return { word: "Danger", tone: "bad" };
  if (c.dump >= 0.2) return { word: "Careful", tone: "warn" };
  if (c.pump >= 0.15) return { word: "Good odds", tone: "good" };
  return { word: "Calm", tone: "calm" };
}

/* ---------------- Model: what the replay shows ---------------- */

/** `end`: when the replay stops (a saved replay: when it was saved); now by default. */
export function build(d: ReplayData, marks: ReplayMark[], end?: number): Model {
  return marks.length ? buildTrade(d, marks, end) : buildCoin(d, end);
}

export function aiCalls(d: ReplayData): [AiCall, "early" | "score"][] {
  const calls: [AiCall, "early" | "score"][] = [];
  if (d.ai?.early) calls.push([d.ai.early, "early"]);
  if (d.ai?.score) calls.push([d.ai.score, "score"]);
  return calls;
}

export function callEvent(c: AiCall, kind: "early" | "score"): Event {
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
export function barsOf(candles: Candle[], t0: number, t1: number) {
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

export function range(bars: { c: number }[]) {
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
export function buildCoin(d: ReplayData, end?: number): Model {
  const candles = [...d.candles].sort((a, b) => a.t - b.t);
  const nowS = end ?? Date.now() / 1000;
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
  return { bars, t0, t1, ref, lo, hi, events, firstBuy: zero, aiLead: lead(near, zero, bars, "launch"), candles: windowCandles(candles, t0, t1), usdPer: usdPer(d), name: d.name, image: d.image };
}

export function buildTrade(d: ReplayData, marks: ReplayMark[], end?: number): Model {
  const ms = [...marks].sort((a, b) => a.ts - b.ts);
  const firstBuy = (ms.find((m) => m.side === "buy") ?? ms[0]).ts;
  const lastMark = ms[ms.length - 1].ts;
  const open = !ms.some((m) => m.side === "sell");
  const candles = [...d.candles].sort((a, b) => a.t - b.t);
  const nowS = end ?? Date.now() / 1000;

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

  return { bars, t0, t1, ref, lo, hi, events, firstBuy, aiLead: lead(near, firstBuy, bars, "first buy"), candles: windowCandles(candles, t0, t1), usdPer: usdPer(d), name: d.name, image: d.image };
}

/** One plain sentence on what Kixo AI said before the price moved, when it called it. */
export function lead(near: [AiCall, "early" | "score"][], firstBuy: number, bars: { t: number; c: number }[], zero: "first buy" | "launch"): string | null {
  // The first call that says something (Danger, Careful, Good odds); a Calm read alone has
  // no headline.
  const first = [...near].sort((a, b) => a[0].at - b[0].at).find(([c]) => callWord(c).tone !== "calm");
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
    // A coin that lost 99.99% still has a price: never "fell 100%".
    const fell = p0 > 0 ? Math.min(99, Math.round((1 - low / p0) * 100)) : 0;
    return fell >= 30 ? `Kixo AI called ${w.word} ${when}. The price then fell ${fell}%.` : `Kixo AI called ${w.word} ${when}.`;
  }
  if (w.tone === "good") {
    const rose = p0 > 0 ? Math.round((high / p0 - 1) * 100) : 0;
    return rose >= 30 ? `Kixo AI called Good odds ${when}. The price then rose ${rose}%.` : `Kixo AI called Good odds ${when}.`;
  }
  return null;
}

export function bucket(cs: Candle[], t0: number, t1: number) {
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

export function priceAt(bars: { t: number; c: number }[], t: number) {
  let v = bars[0]?.c ?? 0;
  for (const b of bars) {
    if (b.t > t) break;
    v = b.c;
  }
  return v;
}

/* ---------------- Words and numbers ---------------- */

export function summary(marks: ReplayMark[]) {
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

export function sol(v: number) {
  if (v < 0.1) return "<0.1 SOL";
  return `${v >= 10 ? v.toFixed(0) : v.toFixed(1)} SOL`;
}

export function usd(v: number) {
  return `$${v >= 1000 ? Math.round(v).toLocaleString("en-US") : v.toFixed(2)}`;
}

export function pctOf(x: number) {
  return x < 0.01 ? "<1%" : x > 0.99 ? ">99%" : `${Math.round(x * 100)}%`;
}

export function span(s: number) {
  s = Math.round(Math.abs(s));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}
