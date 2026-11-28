"use client";
/* One call, as a table row (wide screens) or a card (phones and the coin's popover): who
   called it and their record, the coin, where it was called and where it is now, the call
   track, and what happened after (doubled, halved, the caller's plan, whether the caller
   sold right after). Every figure is Kixo's, from the live market. */
import Link from "next/link";
import { usd } from "@/lib/gateway";
import { tokenHref } from "@/lib/open-token";
import { ago, mins, pctOfX, xs, type Callout } from "@/lib/callouts";
import { TraderAvatar } from "@/components/social/social-bits";
import { TokenLogo } from "@/components/token/token-bits";
import { QuickBuy } from "@/components/trade/quick-buy";

const tone = (x: number | null | undefined) => (x == null ? "text-text-2" : x >= 1 ? "text-positive" : "text-negative");

/** The Kixo Caller Score as a quiet chip; the record is in its tooltip. */
export function ScoreChip({ score, calls, hitRate }: { score: number; calls: number; hitRate: number | null }) {
  const why = `Kixo Caller Score ${score} from ${calls} call${calls === 1 ? "" : "s"} in 30 days${hitRate != null ? `, ${Math.round(hitRate * 100)}% doubled before halving` : ""}`;
  return (
    <span title={why} className="inline-flex h-5 shrink-0 items-center gap-1 rounded border border-border px-1.5 font-mono text-[11px] text-text-2 tabular-nums">
      {score}
      <span className="text-muted">· {calls}</span>
    </span>
  );
}

/** The call track: lowest to highest since the call on one line (log scale), a tick where
 *  it was called and a dot where it is now. */
export function CallTrack({ low, peak, now, width = 96 }: { low: number | null; peak: number | null; now: number | null; width?: number }) {
  const lo = Math.min(low ?? 1, now ?? 1, 1);
  const hi = Math.max(peak ?? 1, now ?? 1, 1);
  const span = Math.log(hi) - Math.log(lo) || 1;
  const at = (x: number) => `${((Math.log(x) - Math.log(lo)) / span) * 100}%`;
  const up = (now ?? 1) >= 1;
  return (
    <span
      className="relative inline-block h-4 shrink-0 align-middle"
      style={{ width }}
      title={`Lowest ${xs(low)} · called at 1x · highest ${xs(peak)} · now ${xs(now)}`}
      aria-label={`Since the call: lowest ${xs(low)}, highest ${xs(peak)}, now ${xs(now)}`}
    >
      <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border" />
      <span className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-text-2/40" style={{ left: at(lo), right: `calc(100% - ${at(hi)})` }} />
      <span className="absolute top-0.5 h-3 w-px bg-text-2" style={{ left: at(1) }} />
      <span className={`absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface ${up ? "bg-positive" : "bg-negative"}`} style={{ left: at(now ?? 1) }} />
    </span>
  );
}

type Flag = { text: string; cls: string; title?: string };

/** What happened after the call, most telling first. */
export function flagsOf(c: Callout): Flag[] {
  const f: Flag[] = [];
  if (c.caller_sold_mins != null && c.caller_sold_mins <= 60)
    f.push({ text: `Caller sold in ${mins(c.caller_sold_mins)}`, cls: "text-warning", title: "The caller sold within an hour of calling: they may have been selling to the people who followed" });
  if (c.doubled_mins != null) f.push({ text: `2x in ${mins(c.doubled_mins)}`, cls: "text-positive", title: "Minutes from the call to twice the market cap" });
  if (c.halved_mins != null) f.push({ text: `Halved in ${mins(c.halved_mins)}`, cls: "text-negative", title: "Minutes from the call to half the market cap" });
  if (c.plan === "target") f.push({ text: `Target ${xs(c.target_x)} hit`, cls: "text-positive", title: "The caller's take profit came before their stop" });
  if (c.plan === "stop") f.push({ text: `Stop −${c.stop_pct}% hit`, cls: "text-negative", title: "The caller's stop came before their take profit" });
  if (c.danger) f.push({ text: "AI Danger at call", cls: "text-warning", title: `Kixo AI gave a ${Math.round((c.dump_chance ?? 0) * 100)}% chance of a fall to 30% within the hour when this was called` });
  if (c.caller_sold_mins != null && c.caller_sold_mins > 60) f.push({ text: `Caller sold after ${mins(c.caller_sold_mins)}`, cls: "text-text-2" });
  else if (c.caller_sold_mins == null && c.caller_held) f.push({ text: "Caller holds", cls: "text-text-2", title: "The caller owned this coin when they called it and has not sold" });
  return f;
}

function planText(c: Callout) {
  if (c.plan != null || (c.target_x == null && c.stop_pct == null)) return null;
  return `Plan: ${[c.target_x != null && `take profit ${xs(c.target_x)}`, c.stop_pct != null && `stop −${c.stop_pct}%`].filter(Boolean).join(", ")}`;
}

function Caller({ c, size = 24 }: { c: Callout; size?: number }) {
  const handle = c.handle ?? "";
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Link href={`/u/${handle}?tab=calls`} className="flex min-w-0 items-center gap-2 text-text hover:text-emerald">
        <TraderAvatar handle={handle || "?"} size={size} src={c.avatar_url} />
        <span className="truncate">{c.display_name || `@${handle}`}</span>
      </Link>
      {c.caller && <ScoreChip score={c.caller.score} calls={c.caller.calls} hitRate={c.caller.hit_rate} />}
    </span>
  );
}

function Coin({ c }: { c: Callout }) {
  return (
    <Link href={tokenHref(c.mint)} className="flex min-w-0 items-center gap-2 text-text hover:text-emerald">
      <TokenLogo src={c.image} symbol={c.symbol} size={24} />
      <span className="truncate font-medium">{c.symbol || c.mint.slice(0, 4)}</span>
    </Link>
  );
}

/** Calls as a dense table. */
export function CallTable({ items, showCoin = true }: { items: Callout[]; showCoin?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[56rem] text-[13px]">
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted">
            <th className="py-2 pl-4 font-normal">Caller</th>
            {showCoin && <th className="py-2 font-normal">Coin</th>}
            <th className="py-2 text-right font-normal">Called at</th>
            <th className="py-2 text-right font-normal">Now</th>
            <th className="py-2 pl-4 font-normal" title="Lowest to highest since the call, the tick is where it was called, the dot is now">
              Since the call
            </th>
            <th className="py-2 text-right font-normal">Highest</th>
            <th className="py-2 pl-4 font-normal">What happened</th>
            <th className="py-2 text-right font-normal">Age</th>
            <th className="py-2 pr-4 text-right font-normal">
              <span className="sr-only">Buy</span>
            </th>
          </tr>
        </thead>
        {items.map((c) => {
          const flags = flagsOf(c);
          const plan = planText(c);
          return (
            <tbody key={c.id} className="group border-b border-border last:border-b-0 hover:bg-surface-2">
              <tr>
                <td className="max-w-56 py-2.5 pl-4">
                  <Caller c={c} />
                </td>
                {showCoin && (
                  <td className="max-w-36 py-2.5">
                    <Coin c={c} />
                  </td>
                )}
                <td className="py-2.5 text-right font-mono text-text-2 tabular-nums">{usd(c.entry_mc)}</td>
                <td className="py-2.5 text-right font-mono tabular-nums">
                  <span className="text-text">{usd(c.now_mc)}</span> <span className={tone(c.x_now)}>{pctOfX(c.x_now)}</span>
                </td>
                <td className="py-2.5 pl-4">
                  <CallTrack low={c.low_x} peak={c.peak_x} now={c.x_now} />
                </td>
                <td className={`py-2.5 text-right font-mono tabular-nums ${tone(c.peak_x)}`}>{xs(c.peak_x)}</td>
                <td className="max-w-64 py-2.5 pl-4">
                  <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                    {flags.length === 0 && <span className="text-muted">{c.open ? "Being followed" : "Closed"}</span>}
                    {flags.slice(0, 2).map((f) => (
                      <span key={f.text} title={f.title} className={f.cls}>
                        {f.text}
                      </span>
                    ))}
                    {flags.length > 2 && (
                      <span className="text-muted" title={flags.slice(2).map((f) => f.text).join(", ")}>
                        +{flags.length - 2}
                      </span>
                    )}
                  </span>
                </td>
                <td className="py-2.5 text-right font-mono text-xs text-muted tabular-nums" title={new Date(c.created_at * 1000).toLocaleString()}>
                  {ago(c.created_at)}
                </td>
                <td className="py-2.5 pr-4 text-right">
                  <QuickBuy mint={c.mint} symbol={c.symbol} />
                </td>
              </tr>
              {(c.note || plan) && (
                <tr>
                  <td colSpan={showCoin ? 9 : 8} className="pb-2.5 pl-12 text-xs text-text-2">
                    {c.note && <span className="break-words">{c.note}</span>}
                    {plan && <span className={c.note ? "ml-3 text-muted" : "text-muted"}>{plan}</span>}
                  </td>
                </tr>
              )}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

/** A call as a card: phones, and the coin page's list. */
export function CallCard({ c, showCoin = true }: { c: Callout; showCoin?: boolean }) {
  const flags = flagsOf(c);
  const plan = planText(c);
  return (
    <article className="flex flex-col gap-2.5 border-b border-border px-4 py-3 last:border-b-0">
      <header className="flex items-center gap-2 text-sm">
        <Caller c={c} />
        <span className="ml-auto shrink-0 font-mono text-xs text-muted" title={new Date(c.created_at * 1000).toLocaleString()}>
          {ago(c.created_at)}
        </span>
      </header>

      <div className="flex items-center gap-3">
        {showCoin && <Coin c={c} />}
        <CallTrack low={c.low_x} peak={c.peak_x} now={c.x_now} width={showCoin ? 88 : 120} />
        <span className="ml-auto">
          <QuickBuy mint={c.mint} symbol={c.symbol} />
        </span>
      </div>

      <dl className="grid grid-cols-4 gap-2 font-mono text-xs tabular-nums">
        <Fig k="Called at" v={usd(c.entry_mc)} />
        <Fig k="Now" v={<span className={tone(c.x_now)}>{pctOfX(c.x_now)}</span>} />
        <Fig k="Highest" v={<span className={tone(c.peak_x)}>{xs(c.peak_x)}</span>} />
        <Fig k={c.x_24h != null ? "After 24h" : "After 1h"} v={<span className={tone(c.x_24h ?? c.x_1h)}>{pctOfX(c.x_24h ?? c.x_1h)}</span>} />
      </dl>

      {c.note && <p className="text-sm break-words text-text-2">{c.note}</p>}

      {(flags.length > 0 || plan) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {flags.map((f) => (
            <span key={f.text} title={f.title} className={f.cls}>
              {f.text}
            </span>
          ))}
          {plan && <span className="text-muted">{plan}</span>}
        </div>
      )}
    </article>
  );
}

function Fig({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="font-sans text-[11px] text-muted">{k}</dt>
      <dd className="truncate text-text">{v}</dd>
    </div>
  );
}
