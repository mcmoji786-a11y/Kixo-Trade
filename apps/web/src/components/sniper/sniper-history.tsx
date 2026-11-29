"use client";
/* Every closed snipe, A to Z: grouped by day with each day's result, filters, when it was
   bought and sold, how long it was held, the size, the exit and why, the result in SOL and
   percent (the demo fill in dollars, with its fee), the transactions of real snipes and the
   share card. */
import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Clock, ExternalLink, History, Image as ImageIcon, TriangleAlert } from "lucide-react";
import { openShareCard } from "@/lib/share";
import { useFeatures } from "@/lib/features";
import { sol } from "@/lib/gateway";
import { solscan } from "@/lib/trade";
import { tokenHref } from "@/lib/open-token";
import { pnl, snipeShare, type SnipePosition } from "@/lib/sniper";
import { formatAge } from "@/components/radar/use-radar-feed";
import { TradeLink } from "@/components/token/trade-link";

type Filter = "all" | "wins" | "losses" | "take profit" | "stop loss" | "other";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "wins", label: "Wins" },
  { key: "losses", label: "Losses" },
  { key: "take profit", label: "Take profit" },
  { key: "stop loss", label: "Stop loss" },
  { key: "other", label: "Time and other" },
];

const resultOf = (p: SnipePosition) => pnl(p, null);
const won = (p: SnipePosition) => (resultOf(p).sol ?? 0) > 0;

function keep(p: SnipePosition, f: Filter) {
  if (f === "all") return true;
  if (f === "wins") return won(p);
  if (f === "losses") return !won(p);
  if (f === "take profit") return p.reason === "take profit" || p.reason === "trailing stop";
  if (f === "stop loss") return p.reason === "stop loss" || p.reason === "dropped";
  return p.reason === "time" || p.reason === "manual" || !p.reason;
}

const dayKey = (ts: number) => new Date(ts * 1000).toDateString();
function dayLabel(ts: number) {
  const d = new Date(ts * 1000);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}
const clock = (ts: number) => new Date(ts * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const signedSol = (v: number) => `${v >= 0 ? "+" : "−"}${sol(Math.abs(v))}`;

export function SniperHistory({ closed, solUsd, onClear }: { closed: SnipePosition[]; solUsd: number | null; onClear: () => void }) {
  const [filter, setFilter] = useState<Filter>("all");
  const sorted = useMemo(() => [...closed].sort((a, b) => (b.exitTs ?? 0) - (a.exitTs ?? 0)), [closed]);
  const list = sorted.filter((p) => keep(p, filter));

  const wins = closed.filter(won);
  const losses = closed.filter((p) => !won(p));
  const avg = (xs: SnipePosition[]) => (xs.length ? xs.reduce((t, p) => t + (resultOf(p).pct ?? 0), 0) / xs.length : null);
  const avgWin = avg(wins);
  const avgLoss = avg(losses);
  const avgHold = closed.length ? closed.reduce((t, p) => t + ((p.exitTs ?? p.entryTs) - p.entryTs), 0) / closed.length : null;
  const total = closed.reduce((t, p) => t + (resultOf(p).sol ?? 0), 0);

  const days: { key: string; label: string; items: SnipePosition[]; sum: number }[] = [];
  for (const p of list) {
    const k = dayKey(p.exitTs ?? p.entryTs);
    let d = days.at(-1);
    if (!d || d.key !== k) {
      d = { key: k, label: dayLabel(p.exitTs ?? p.entryTs), items: [], sum: 0 };
      days.push(d);
    }
    d.items.push(p);
    d.sum += resultOf(p).sol ?? 0;
  }

  return (
    <section className="rounded-2xl border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <span className="flex items-center gap-2 text-sm font-medium text-text">
          <History size={16} strokeWidth={1.75} className="text-text-2" />
          History
          <span className="font-mono text-xs font-normal text-muted">{closed.length}</span>
        </span>
        {closed.length > 0 && (
          <button type="button" onClick={() => confirm("Clear the sniper's history in this browser?") && onClear()} className="text-xs text-muted hover:text-text">
            Clear
          </button>
        )}
      </div>

      {closed.length > 0 && (
        <dl className="grid grid-cols-2 gap-px border-b border-border bg-border sm:grid-cols-5">
          <Fig label="Result" value={signedSol(total)} sub={solUsd ? `${total >= 0 ? "+" : "−"}$${Math.abs(total * solUsd).toFixed(2)}` : undefined} tone={total >= 0 ? "text-positive" : "text-negative"} />
          <Fig label="Wins / losses" value={`${wins.length} / ${losses.length}`} sub={`${((wins.length / closed.length) * 100).toFixed(0)}% won`} />
          <Fig label="Average win" value={avgWin != null ? `+${avgWin.toFixed(0)}%` : "—"} tone="text-positive" />
          <Fig label="Average loss" value={avgLoss != null ? `${avgLoss.toFixed(0)}%` : "—"} tone="text-negative" />
          <Fig label="Average hold" value={avgHold != null ? formatAge(avgHold) : "—"} />
        </dl>
      )}

      {closed.length > 0 && (
        <div role="tablist" aria-label="Filter history" className="flex gap-1 overflow-x-auto border-b border-border px-3 py-2">
          {FILTERS.map((f) => {
            const n = closed.filter((p) => keep(p, f.key)).length;
            return (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={filter === f.key}
                onClick={() => setFilter(f.key)}
                className={`flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs transition-colors ${filter === f.key ? "bg-surface-3 text-text" : "text-text-2 hover:text-text"}`}
              >
                {f.label}
                <span className="font-mono text-muted">{n}</span>
              </button>
            );
          })}
        </div>
      )}

      {closed.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-8 py-12 text-center">
          <History size={18} strokeWidth={1.5} className="text-muted" />
          <p className="text-sm text-text-2">No closed snipes yet</p>
          <p className="max-w-sm text-xs text-muted">Every snipe the sniper buys and sells shows here, with when, why it sold and what it made</p>
        </div>
      ) : list.length === 0 ? (
        <p className="px-8 py-10 text-center text-sm text-muted">No snipes match this filter</p>
      ) : (
        <div className="max-h-[640px] overflow-auto">
          <table className="w-full min-w-200 text-sm whitespace-nowrap">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr className="h-9 border-b border-border text-left text-xs text-muted">
                <th className="pl-4 font-normal">Coin</th>
                <th className="px-3 font-normal">Bought</th>
                <th className="px-3 font-normal">Sold</th>
                <th className="px-3 text-right font-normal">Held</th>
                <th className="px-3 text-right font-normal">Size</th>
                <th className="px-3 text-right font-normal">Entry MC</th>
                <th className="px-3 font-normal">Why it sold</th>
                <th className="px-3 text-right font-normal">Result</th>
                <th className="pr-4" />
              </tr>
            </thead>
            {days.map((d) => (
              <tbody key={d.key}>
                <tr className="h-9 bg-bg/40">
                  <td colSpan={9} className="px-4 text-xs">
                    <span className="text-text-2">{d.label}</span>
                    <span className="ml-2 font-mono text-muted">{d.items.length} snipes</span>
                    <span className={`ml-2 font-mono ${d.sum >= 0 ? "text-positive" : "text-negative"}`}>{signedSol(d.sum)}</span>
                  </td>
                </tr>
                {d.items.map((p) => (
                  <Row key={p.id} p={p} solUsd={solUsd} />
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}
    </section>
  );
}

function Fig({ label, value, sub, tone = "text-text" }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="bg-surface px-4 py-3">
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className={`mt-0.5 font-mono text-base tabular-nums ${tone}`}>{value}</dd>
      {sub && <p className="font-mono text-[11px] text-muted">{sub}</p>}
    </div>
  );
}

function Row({ p, solUsd }: { p: SnipePosition; solUsd: number | null }) {
  const r = resultOf(p);
  const up = (r.sol ?? 0) >= 0;
  const held = (p.exitTs ?? p.entryTs) - p.entryTs;
  return (
    <>
      <tr className="row-in h-12 border-b border-border hover:bg-surface-2">
        <td className="pl-4">
          <span className="flex items-center gap-2">
            <span className={`grid size-6 place-items-center rounded-md ${up ? "bg-positive/10 text-positive" : "bg-negative/10 text-negative"}`}>{up ? <ArrowUpRight size={14} strokeWidth={1.75} /> : <ArrowDownRight size={14} strokeWidth={1.75} />}</span>
            <span className="flex flex-col leading-4">
              <Link href={tokenHref(p.mint)} className="text-text hover:text-cyan">
                {p.symbol || `${p.mint.slice(0, 4)}…`}
              </Link>
              <span className="text-[11px] text-muted">
                {p.account ?? "paper"}
                {p.ai ? " · Kixo AI" : ""}
                {p.entrySafety != null ? ` · safety ${p.entrySafety}%` : ""}
              </span>
            </span>
          </span>
        </td>
        <td className="px-3 font-mono text-xs text-text-2">{clock(p.entryTs)}</td>
        <td className="px-3 font-mono text-xs text-text-2">{p.exitTs ? clock(p.exitTs) : "—"}</td>
        <td className="px-3 text-right font-mono text-xs text-text-2">
          <span className="inline-flex items-center gap-1">
            <Clock size={12} strokeWidth={1.5} className="text-muted" />
            {formatAge(held)}
          </span>
        </td>
        <td className="px-3 text-right font-mono text-text-2">
          {sol(p.sizeSol)}
          {solUsd ? <span className="ml-1.5 text-xs text-muted">${(p.sizeSol * solUsd).toFixed(2)}</span> : null}
        </td>
        <td className="px-3 text-right font-mono text-text-2">{p.entryMcSol.toFixed(1)} SOL</td>
        <td className="px-3">
          <ExitTag reason={p.reason} />
        </td>
        <td className={`px-3 text-right font-mono ${r.sol == null ? "text-muted" : up ? "text-positive" : "text-negative"}`}>
          <span className="flex flex-col items-end leading-4">
            <span>
              {r.sol == null ? "—" : signedSol(r.sol)}
              {r.pct != null && <span className="ml-1.5 text-xs opacity-80">{`${r.pct >= 0 ? "+" : ""}${r.pct.toFixed(0)}%`}</span>}
            </span>
            {p.pnlUsd != null && (
              <span className="text-[11px] text-muted">
                {p.pnlUsd >= 0 ? "+" : "−"}${Math.abs(p.pnlUsd).toFixed(2)}
                {p.exitFeeUsd != null ? ` · fee $${p.exitFeeUsd.toFixed(2)}` : ""}
              </span>
            )}
          </span>
        </td>
        <td className="pr-4 text-right">
          <span className="inline-flex items-center gap-2">
            {p.buySig && <TxLink sig={p.buySig} label="Buy" />}
            {p.sellSig && <TxLink sig={p.sellSig} label="Sell" />}
            <CardButton p={p} />
            <TradeLink mint={p.mint} />
          </span>
        </td>
      </tr>
      {p.error && (
        <tr className="border-b border-border">
          <td colSpan={9} className="px-4 pb-2 text-xs text-warning">
            <span className="inline-flex items-center gap-1.5">
              <TriangleAlert size={12} strokeWidth={1.5} />
              {p.error}
            </span>
          </td>
        </tr>
      )}
    </>
  );
}

function TxLink({ sig, label }: { sig: string; label: string }) {
  return (
    <a href={solscan(sig)} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs text-text-2 hover:bg-surface-3 hover:text-text">
      {label}
      <ExternalLink size={12} strokeWidth={1.5} />
    </a>
  );
}

/** The share card of a closed demo snipe, from its actual sell fill. Paper and real
 *  snipes have none (the card says "Demo account"). */
function CardButton({ p }: { p: SnipePosition }) {
  const shareOn = useFeatures().share_cards;
  const card = snipeShare(p);
  if (!shareOn || !card) return null;
  return (
    <button
      type="button"
      onClick={() => openShareCard(card)}
      aria-label={`Share card for ${p.symbol || "this snipe"}`}
      className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs text-text-2 hover:bg-surface-3 hover:text-text"
    >
      <ImageIcon size={12} strokeWidth={1.5} />
      Card
    </button>
  );
}

export function ExitTag({ reason }: { reason?: string }) {
  const tone = reason === "take profit" || reason === "trailing stop" ? "border-positive/30 text-positive" : reason === "stop loss" || reason === "dropped" ? "border-negative/30 text-negative" : "border-border text-text-2";
  return <span className={`inline-flex h-5 items-center rounded-full border px-2 text-[11px] ${tone}`}>{reason ?? "—"}</span>;
}
