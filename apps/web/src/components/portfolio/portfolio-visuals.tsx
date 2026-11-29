"use client";
/* The portfolio's pictures: the account-value curve (the page's one big chart), where the
   money sits, profit by coin and by who placed the trade, and coin pictures. */
import { useEffect, useMemo, useRef, useState } from "react";
import { GATEWAY_HTTP } from "@/lib/gateway";
import type { DemoAccount, DemoTrade } from "@/lib/demo";
import { money, signed } from "@/components/trade/trade-panel";

/* ---------------- Coin pictures ---------------- */

const IMAGES = new Map<string, string | null>();

/** Pictures for these coins from the gateway's market data, fetched once per coin. */
export function useCoinImages(mints: string[]) {
  const key = mints.join(",");
  const [, bump] = useState(0);
  useEffect(() => {
    let alive = true;
    const missing = key.split(",").filter((m) => m && !IMAGES.has(m));
    missing.forEach((m) => IMAGES.set(m, null));
    void Promise.all(
      missing.map((m) =>
        fetch(`${GATEWAY_HTTP}/token/${encodeURIComponent(m)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((t) => IMAGES.set(m, (t?.image as string | undefined) ?? null))
          .catch(() => {}),
      ),
    ).then(() => alive && missing.length && bump((n) => n + 1));
    return () => {
      alive = false;
    };
  }, [key]);
  return (mint: string) => IMAGES.get(mint) ?? null;
}

/* ---------------- Account value over time ---------------- */

export type Range = "1d" | "7d" | "30d" | "all";
const RANGE_SECS: Record<Range, number> = { "1d": 86_400, "7d": 7 * 86_400, "30d": 30 * 86_400, all: Infinity };

type Point = { t: number; v: number; label: string; delta: number };

/** The account's value after each closed trade this round (start + profit taken so far),
 *  and now (cash and open positions at what they would sell for). */
export function equityPoints(account: DemoAccount, round: DemoTrade[]): Point[] {
  const sells = round.filter((t) => t.side === "sell" && t.realized_usd != null).sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const first = round.length ? Math.min(...round.map((t) => Date.parse(t.ts))) / 1000 : Date.now() / 1000 - 3600;
  const pts: Point[] = [{ t: first - 60, v: account.start_usd, label: "Start", delta: 0 }];
  let v = account.start_usd;
  for (const s of sells) {
    const d = Number(s.realized_usd);
    v += d;
    pts.push({ t: Date.parse(s.ts) / 1000, v, label: `Sold ${s.symbol || "coin"}`, delta: d });
  }
  pts.push({ t: Date.now() / 1000, v: account.equity_usd, label: "Now, with open positions", delta: account.equity_usd - v });
  return pts;
}

export function EquityChart({ points, start, range }: { points: Point[]; start: number; range: Range }) {
  const box = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const shown = useMemo(() => {
    if (range === "all") return points;
    // "Now" is the last point (the live value).
    const from = (points[points.length - 1]?.t ?? 0) - RANGE_SECS[range];
    const inside = points.filter((p) => p.t >= from);
    // The value when the window opened, so the line starts at the right height.
    const before = [...points].reverse().find((p) => p.t < from);
    return before ? [{ ...before, t: from, label: "Window start", delta: 0 }, ...inside] : inside;
  }, [points, range]);
  if (shown.length < 2) return <div className="flex h-64 items-center justify-center text-sm text-text-2">Your curve starts after your first closed trade</div>;

  const W = 1000;
  const H = 260;
  const PAD = 8;
  // Each step gets the same width (trades can be seconds or days apart); times show on hover.
  const n = shown.length - 1;
  const vals = shown.map((p) => p.v).concat(start);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = hi - lo || Math.max(1, hi * 0.02);
  const x = (i: number) => (i / Math.max(1, n)) * W;
  const y = (v: number) => PAD + (1 - (v - lo) / span) * (H - PAD * 2);
  // A stepped line: the value holds until the next closed trade.
  const d = shown.map((p, i) => (i === 0 ? `M0 ${y(p.v).toFixed(1)}` : `H${x(i).toFixed(1)} V${y(p.v).toFixed(1)}`)).join(" ");
  const up = shown[shown.length - 1].v >= start;
  const stroke = up ? "var(--mx-positive, #4cc38a)" : "var(--mx-negative, #e5484d)";
  const h = hover != null ? shown[hover] : null;

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    setHover(Math.min(n, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * n))));
  };

  return (
    <div className="relative">
      <svg ref={box} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-64 w-full cursor-crosshair" onMouseMove={onMove} onMouseLeave={() => setHover(null)} aria-label="Account value over time">
        <defs>
          <linearGradient id="eq-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.22" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((g) => (
          <line key={g} x1="0" x2={W} y1={H * g} y2={H * g} className="stroke-border" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        ))}
        {/* Where the round started */}
        <line x1="0" x2={W} y1={y(start)} y2={y(start)} className="stroke-text-2/40" strokeDasharray="4 4" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        <path d={`${d} V${H} H0 Z`} fill="url(#eq-fill)" />
        <path d={d} fill="none" stroke={stroke} strokeWidth="2.25" vectorEffect="non-scaling-stroke" />
        {h && <line x1={x(hover!)} x2={x(hover!)} y1="0" y2={H} className="stroke-text-2/50" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
      </svg>
      {/* Dots drawn over the stretched chart, so they stay round. */}
      {h && (
        <span className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface" style={{ left: `${(x(hover!) / W) * 100}%`, top: `${(y(h.v) / H) * 100}%`, background: stroke }} />
      )}
      <span className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: "100%", top: `${(y(shown[shown.length - 1].v) / H) * 100}%`, background: stroke, boxShadow: `0 0 0 4px color-mix(in srgb, ${stroke} 25%, transparent)` }} />
      {h && (
        <div className="pointer-events-none absolute top-2 rounded-lg border border-border bg-surface/95 px-3 py-2 text-xs shadow-xl backdrop-blur" style={{ left: `clamp(0px, calc(${(x(hover!) / W) * 100}% - 90px), calc(100% - 180px))` }}>
          <p className="font-mono text-sm text-text tabular-nums">{money(h.v)}</p>
          <p className="text-text-2">{h.label}</p>
          {h.delta !== 0 && <p className={`font-mono tabular-nums ${h.delta > 0 ? "text-positive" : "text-negative"}`}>{signed(h.delta)}</p>}
          <p className="mt-0.5 text-muted">{new Date(h.t * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</p>
        </div>
      )}
    </div>
  );
}

/* ---------------- Where the money is ---------------- */

const SHADES = ["bg-emerald", "bg-cyan", "bg-emerald/60", "bg-cyan/60", "bg-emerald/35", "bg-cyan/35"];

export function Allocation({ account }: { account: DemoAccount }) {
  const parts = [
    ...account.positions.map((p) => ({ name: p.symbol || p.mint.slice(0, 4), v: Math.max(0, p.value_usd ?? 0) })).sort((a, b) => b.v - a.v),
  ];
  const coins = parts.reduce((a, p) => a + p.v, 0);
  const total = Math.max(1, coins + account.cash_usd);
  const top = parts.slice(0, 5);
  const rest = parts.slice(5).reduce((a, p) => a + p.v, 0);
  const rows = [...top.map((p, i) => ({ ...p, cls: SHADES[i] })), ...(rest > 0 ? [{ name: "Others", v: rest, cls: SHADES[5] }] : []), { name: "Cash", v: account.cash_usd, cls: "bg-text-2/25" }];
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-surface-3">
        {rows.map((r) => (
          <span key={r.name} title={`${r.name}: ${money(r.v)}`} className={`grow-x h-full ${r.cls}`} style={{ width: `${(r.v / total) * 100}%` }} />
        ))}
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        {rows.map((r) => (
          <li key={r.name} className="flex items-center gap-2">
            <span className={`size-2.5 shrink-0 rounded-sm ${r.cls}`} />
            <span className="truncate text-text-2">{r.name}</span>
            <span className="ml-auto font-mono text-xs text-text tabular-nums">{((r.v / total) * 100).toFixed(1)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------------- Profit by coin, and by who placed the trade ---------------- */

export function RankedBars({ rows, empty }: { rows: { key: string; label: React.ReactNode; v: number; sub?: string }[]; empty: string }) {
  if (!rows.length) return <p className="py-6 text-center text-sm text-text-2">{empty}</p>;
  const max = Math.max(1e-9, ...rows.map((r) => Math.abs(r.v)));
  return (
    <ul className="flex flex-col gap-2.5">
      {rows.map((r) => (
        <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_88px] items-center gap-3 text-sm">
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              {r.label}
              {r.sub && <span className="truncate text-xs text-muted">{r.sub}</span>}
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
              <span className={`grow-x block h-full rounded-full ${r.v >= 0 ? "bg-positive" : "bg-negative"}`} style={{ width: `${Math.max(2, (Math.abs(r.v) / max) * 100)}%` }} />
            </div>
          </div>
          <span className={`text-right font-mono tabular-nums ${r.v >= 0 ? "text-positive" : "text-negative"}`}>{signed(r.v)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Wins and losses as one bar. */
export function WinBar({ wins, losses }: { wins: number; losses: number }) {
  const n = Math.max(1, wins + losses);
  return (
    <div className="flex h-1.5 overflow-hidden rounded-full bg-surface-3" aria-label={`${wins} wins, ${losses} losses`}>
      <span className="grow-x h-full bg-positive" style={{ width: `${(wins / n) * 100}%` }} />
      <span className="h-full bg-negative/70" style={{ width: `${(losses / n) * 100}%` }} />
    </div>
  );
}
