"use client";
/* Kixo AI's next minutes in the analysis popup: the scalp model (ai/scalp.py, trained by
   ai/train_scalp.py) read from the coin's live trades every few seconds, while the popup is
   open. It answers what happens in the next 1, 2 and 5 minutes, and keeps the readings so
   the trend is visible. Only for coins on their launch curve, the market it learned on. */
import { useEffect, useState } from "react";
import { Zap } from "lucide-react";
import { useTokenBook } from "@/components/trade/use-token-book";
import { scalpRead, useScalp, type Scalp } from "@/lib/agent/scalp";
import { pct } from "@/lib/ai-risk";
import { ShieldAlert } from "lucide-react";

const READ = {
  hot: { word: "Hot", tone: "text-positive", line: "Buyers are in control: a real chance of a quick move up in the next couple of minutes", timing: "Timing: a good moment to enter, if the hour outlook below agrees" },
  mixed: { word: "Mixed", tone: "text-text", line: "No clear edge in the next couple of minutes", timing: "Timing: no edge either way right now" },
  weak: { word: "Weak", tone: "text-negative", line: "Momentum is fading: a dip is more likely than a pop in the next couple of minutes", timing: "Timing: wait. Even on a coin worth buying, a better entry usually comes in the next minutes" },
} as const;

/** The coin's live next-minute read: its trade book and the latest reading. */
export function useNextMinutes(mint: string, launchedAt: number | null) {
  const book = useTokenBook(mint);
  const onCurve = book.status === "live" && book.source === "curve";
  // A young coin trading in a pool (graduated, or another launchpad) gets an estimate from
  // its live trades too; older pool coins use the market forecast.
  const start = launchedAt ?? (book.status === "live" ? (book.candles[0]?.t ?? null) : null);
  const [born] = useState(() => Date.now() / 1000);
  const young = start != null && born - start < POOL_MAX_AGE_S;
  const pool = book.status === "live" && !onCurve && young;
  const s = useScalp(mint, book, start, mint.endsWith("pump") ? "pump.fun" : null, true, pool);
  return { mint, book, s, curve: onCurve || pool, estimate: pool };
}
/** Pool coins younger than this get the next-minutes read as an estimate. */
const POOL_MAX_AGE_S = 3600;
export type NextMinutesState = ReturnType<typeof useNextMinutes>;

export function nextRead(nm: NextMinutesState) {
  const r = scalpRead(nm.s);
  return r ? READ[r] : null;
}

export function NextMinutes({ nm }: { nm: NextMinutesState }) {
  const { mint, book, s } = nm;
  const [seen, setSeen] = useState<{ mint: string; list: Scalp[] }>({ mint, list: [] });
  const [now, setNow] = useState(0);

  // Every reading, so the popup shows where the chances are heading.
  if (s && (seen.mint !== mint || seen.list[seen.list.length - 1]?.at !== s.at)) {
    setSeen({ mint, list: [...(seen.mint === mint ? seen.list : []), s].slice(-40) });
  }
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const curve = nm.curve;
  const read = scalpRead(s);
  const age = s && now ? Math.max(0, Math.round((now - s.at) / 1000)) : null;

  return (
    <section className="mb-3 rounded-xl border border-border bg-bg/60 p-4">
      <div className="flex items-center gap-2">
        <Zap size={14} strokeWidth={1.75} className="text-cyan" />
        <span className="text-sm font-medium text-text">Next minutes</span>
        {curve && (
          <span className="flex items-center gap-1.5 text-xs text-emerald">
            <span className="live-ring size-1.5 rounded-full bg-emerald" />
            live
          </span>
        )}
        <span className="ml-auto font-mono text-[11px] text-muted">{age != null ? `updated ${age}s ago` : ""}</span>
      </div>

      {book.status === "loading" ? (
        <p className="mt-3 text-sm text-text-2">Connecting to the coin&apos;s live trades</p>
      ) : !curve ? (
        <p className="mt-3 text-sm text-text-2">The next-minute read works on coins still on their launch curve. This coin has its next-hour forecast below</p>
      ) : !s || !read ? (
        <p className="mt-3 text-sm text-text-2">Quiet: fewer than 3 trades in the last 2 minutes, so there is nothing to read. Quiet coins rarely move; this updates by itself when trading starts</p>
      ) : (
        <>
          <p className="mt-3">
            <span className={`text-xl font-medium ${READ[read].tone}`}>{READ[read].word}</span>
            <span className="ml-2 text-sm text-text-2">{READ[read].line}</span>
          </p>
          <p className="mt-1 text-xs text-muted">{READ[read].timing}</p>
          <dl className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border">
            <Chance label="Up 10%" when="next 1 min" v={s.up10_1m} good />
            <Chance label="Up 20%" when="next 2 min" v={s.up20_2m} good />
            <Chance label="Up 50%" when="next 5 min" v={s.up50_5m} good />
            <Chance label="Down 15%" when="next 2 min" v={s.down15_2m} />
          </dl>
          {s.up30_10m != null && s.down50_10m != null && (
            <>
              <p className="mt-3 text-xs text-text-2">Next 10 minutes</p>
              <dl className="mt-1.5 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border">
                <Chance label="Up 30%" when="next 10 min" v={s.up30_10m} good />
                <Chance label="Falls to half" when="next 10 min" v={s.down50_10m} />
              </dl>
            </>
          )}
          {seen.list.length >= 3 && <Trend list={seen.list} />}
          {s.proven && s.line != null && s.scalp_win >= s.line && (
            <p className="mt-3 rounded-lg border border-positive/30 bg-positive/5 px-3 py-2 text-xs leading-5 text-text-2">
              <span className="text-positive">Scalp signal.</span> The tested quick trade: buy small, sell at +20%, sell at once at −10%, and never hold past 2 minutes
            </p>
          )}
        </>
      )}
      <p className="mt-3 text-[11px] leading-4 text-muted">Read from the last 2 minutes of trades and updated every few seconds while this is open. A model&apos;s estimate, not a promise</p>
    </section>
  );
}

/** One horizon in plain words: which way it leans and how sure. `strong` and `lean` are
 *  the chances at which a side is called likely or leaning. */
export type Lean = {
  word: string;
  dir: "up" | "down" | "flat" | "both" | "none";
  detail: string;
  /** How sure the call is (the popup's "What happens next" always picks a side). */
  conf?: "Strong" | "Medium" | "Weak";
};
/** Checked against what coins really did (ai/check_next_minutes.py): when both chances are
 *  high the coin swings hard both ways, so that is said as one warning, not as up or down. */
/** The way a person would say it. "Likely" only when it is more likely than not (50%+)
 *  and clearly more than the other way; "Leans" when one way is clearly ahead; "Big moves
 *  both ways" only when both are likely and close (71% up against 35% down leans up, it is
 *  not "wild"); "Calm" when neither is likely. */
export function lean(up: number | null | undefined, down: number | null | undefined, upSays: string, downSays: string, strong = 0.5, soft = 0.35, wild = 0.4): Lean {
  if (up == null || down == null) return { word: "—", dir: "none", detail: "" };
  const gap = up - down;
  const likely = Math.max(strong, 0.5);
  const both = `${pct(up)} up · ${pct(down)} down`;
  // Both likely and close: two near-equal numbers say nothing, so say it in words.
  if (up >= wild && down >= wild && Math.abs(gap) < 0.1) return { word: "Big moves both ways", dir: "both", detail: `${pct(Math.min(up, down))}+ chance each way · no clear direction` };
  if (down >= soft && -gap >= 0.1) return { word: down >= likely && -gap >= 0.2 ? "Likely to fall" : "Leans down", dir: "down", detail: up >= soft ? both : `${pct(down)} chance ${downSays}` };
  if (up >= soft && gap >= 0.1) return { word: up >= likely && gap >= 0.2 ? "Likely to rise" : "Leans up", dir: "up", detail: down >= soft ? both : `${pct(up)} chance ${upSays}` };
  if (up < soft && down < soft) return { word: "Calm", dir: "flat", detail: both };
  return { word: "No clear direction", dir: "both", detail: both };
}

/** What is happening in the last 10 seconds of trades: a fast move, the creator selling, or
 *  a whale selling. Not a forecast: the live tape, read the moment it happens. */
export type LiveMove = { tone: "bad" | "good"; text: string; key: string };
export function liveMove(book: NextMinutesState["book"], nowSecs: number): LiveMove | null {
  if (book.status !== "live" || book.trades.length < 2) return null;
  const list = [...book.trades].sort((a, b) => a.ts - b.ts);
  const recent = list.filter((t) => t.ts >= nowSecs - 10);
  if (!recent.length) return null;
  const before = [...list].reverse().find((t) => t.ts < nowSecs - 10) ?? recent[0];
  const last = recent[recent.length - 1];
  const chg = before.mc_sol > 0 ? (last.mc_sol / before.mc_sol - 1) * 100 : 0;
  const devSell = recent.find((t) => t.dev && !t.is_buy);
  if (devSell) return { tone: "bad", text: `The creator just sold (${devSell.sol.toFixed(2)} SOL)`, key: "dev" };
  if (chg <= -8) return { tone: "bad", text: `Falling fast: ${chg.toFixed(0)}% in the last 10 seconds`, key: "down" };
  const whale = recent.find((t) => !t.is_buy && t.sol >= 5);
  if (whale) return { tone: "bad", text: `A whale just sold ${whale.sol.toFixed(1)} SOL`, key: "whale" };
  const whaleBuy = recent.find((t) => t.is_buy && t.sol >= 5);
  if (whaleBuy) return { tone: "good", text: `A whale just bought ${whaleBuy.sol.toFixed(1)} SOL`, key: "whale-buy" };
  if (chg >= 8) return { tone: "good", text: `Rising fast: +${chg.toFixed(0)}% in the last 10 seconds`, key: "up" };
  return null;
}

export type Rug = { level: "High" | "Medium" | "Low"; cls: string; why: string[] };

/** The rug risk from everything Kixo knows, so it never contradicts another number in the
 *  popup: the AI's crash chance for the hour, how often past coins like it crashed, the
 *  next 10 and 2 minutes, the safety score and the live check's red flags. The worst wins. */
export function rugRisk(x: { hour: number | null; crashed: number | null; tenMin: number | null; down2m: number | null; safety: number | null; red: number; devSoldAll: boolean; buy: number | null }): Rug {
  const high: string[] = [];
  const mid: string[] = [];
  const add = (v: number | null | undefined, hi: number, md: number, say: string) => {
    if (v == null) return;
    if (v >= hi) high.push(say);
    else if (v >= md) mid.push(say);
  };
  add(x.hour, 0.4, 0.2, `Kixo AI: ${x.hour != null ? pct(x.hour) : ""} chance it loses most of its value this hour`);
  add(x.crashed, 0.4, 0.2, `${x.crashed != null ? pct(x.crashed) : ""} of past coins like it crashed`);
  add(x.tenMin, 0.4, 0.2, `${x.tenMin != null ? pct(x.tenMin) : ""} chance it falls to half in 10 minutes`);
  if (x.down2m != null && x.down2m >= 0.6) mid.push(`${pct(x.down2m)} chance it drops 15% in 2 minutes`);
  if (x.safety != null) {
    if (x.safety < 35) high.push(`safety score ${x.safety}/100`);
    else if (x.safety < 60) mid.push(`safety score ${x.safety}/100`);
  }
  if (x.devSoldAll) high.push("the creator sold everything");
  if (x.red >= 2) high.push(`${x.red} red flags in the live check`);
  else if (x.red === 1) mid.push("a red flag in the live check");
  if (x.buy != null && x.buy < 35) mid.push(`Buy Score ${x.buy}/100`);
  if (high.length) return { level: "High", cls: "border-negative/50 text-negative", why: [...high, ...mid] };
  if (mid.length) return { level: "Medium", cls: "border-warning/50 text-warning", why: mid };
  return { level: "Low", cls: "border-positive/40 text-positive", why: [] };
}

/** The rug risk in the full analysis: the level, why, and the two crash chances. */
export function RugRiskCard({ rug, hour, tenMin }: { rug: Rug; hour: number | null; tenMin: number | null }) {
  return (
    <section className={`mb-3 rounded-xl border-2 bg-bg/60 p-4 ${rug.cls}`}>
      <div className="flex items-center gap-2">
        <ShieldAlert size={15} strokeWidth={1.75} />
        <span className="text-sm font-medium text-text">Rug risk</span>
        <span className="ml-auto text-lg font-semibold">{rug.level}</span>
      </div>
      {rug.why.length > 0 && <p className="mt-2 text-xs leading-5 text-text-2">Because: {rug.why.slice(0, 3).join("; ")}</p>}
      <dl className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border">
        <div className="bg-surface px-3 py-2">
          <dt className="text-[11px] text-muted">Loses most of its value, this hour</dt>
          <dd className="font-mono text-lg text-text">{hour != null ? pct(hour) : "—"}</dd>
          <p className="text-[10px] text-muted">{hour != null ? "Kixo AI, from its first 2 minutes" : "scored at minute 2"}</p>
        </div>
        <div className="bg-surface px-3 py-2">
          <dt className="text-[11px] text-muted">Falls to half, next 10 minutes</dt>
          <dd className="font-mono text-lg text-text">{tenMin != null ? pct(tenMin) : "—"}</dd>
          <p className="text-[10px] text-muted">{tenMin != null ? "live, from the last 2 minutes" : "needs live trades"}</p>
        </div>
      </dl>
    </section>
  );
}

function Chance({ label, when, v, good = false }: { label: string; when: string; v: number; good?: boolean }) {
  return (
    <div className="bg-surface px-3 py-2">
      <dt className="flex items-baseline justify-between text-[11px] text-muted">
        <span>
          <span className="text-text-2">{label}</span> · {when}
        </span>
        <span className={`font-mono text-sm ${good ? "text-positive" : "text-negative"}`}>{pct(v)}</span>
      </dt>
      <dd className="mt-1.5 h-1 overflow-hidden rounded-full bg-surface-3">
        <span className={`block h-full rounded-full transition-[width] duration-500 ${good ? "bg-positive" : "bg-negative"}`} style={{ width: `${Math.max(2, v * 100)}%` }} />
      </dd>
    </div>
  );
}

/** The chance of +10% within a minute (green) and of −15% within two (red), reading by
 *  reading since the popup opened. */
function Trend({ list }: { list: Scalp[] }) {
  const w = 300;
  const h = 48;
  const x = (i: number) => (i / (list.length - 1)) * w;
  const y = (v: number) => 2 + (1 - v) * (h - 4);
  const path = (k: "up10_1m" | "down15_2m") => list.map((s, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(s[k]).toFixed(1)}`).join("");
  return (
    <div className="mt-3">
      <div className="flex justify-between text-[10px] text-muted">
        <span>
          <span className="text-positive">up 10%</span> and <span className="text-negative">down 15%</span> chance, reading by reading
        </span>
        <span className="font-mono">{list.length} readings</span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="mt-1 h-12 w-full" role="img" aria-label="How the next-minute chances moved">
        <line x1="0" x2={w} y1={y(0.5)} y2={y(0.5)} stroke="currentColor" className="text-border" strokeDasharray="3 3" />
        <path d={path("up10_1m")} fill="none" stroke="currentColor" className="text-positive" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        <path d={path("down15_2m")} fill="none" stroke="currentColor" className="text-negative" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}
