"use client";
/* One call: who called it and their record, the coin, where it was called and where it is
   now, the highest since, and what happened after (doubled, halved, the caller's plan,
   whether the caller sold right after). Every figure is Kixo's, from the live market. */
import Link from "next/link";
import { usd } from "@/lib/gateway";
import { tokenHref } from "@/lib/open-token";
import { ago, mins, pctOfX, xs, type Callout } from "@/lib/callouts";
import { TraderAvatar } from "@/components/social/social-bits";

const tone = (x: number | null | undefined) => (x == null ? "text-text-2" : x >= 1 ? "text-positive" : "text-negative");

/** The Kixo Caller Score as a quiet chip; the record is in its tooltip. */
export function ScoreChip({ score, calls, hitRate }: { score: number; calls: number; hitRate: number | null }) {
  const why = `Kixo Caller Score ${score} from ${calls} call${calls === 1 ? "" : "s"} in 30 days${hitRate != null ? `, ${Math.round(hitRate * 100)}% doubled before halving` : ""}`;
  return (
    <span title={why} className="inline-flex h-5 items-center gap-1 rounded border border-border px-1.5 font-mono text-[11px] text-text-2 tabular-nums">
      {score}
      <span className="text-muted">· {calls}</span>
    </span>
  );
}

export function CallCard({ c, showCoin = true }: { c: Callout; showCoin?: boolean }) {
  const handle = c.handle ?? "";
  const flags: { text: string; cls: string; title?: string }[] = [];
  if (c.doubled_mins != null) flags.push({ text: `2x in ${mins(c.doubled_mins)}`, cls: "text-positive" });
  if (c.halved_mins != null) flags.push({ text: `Halved after ${mins(c.halved_mins)}`, cls: "text-negative" });
  if (c.plan === "target") flags.push({ text: `Target ${xs(c.target_x)} reached`, cls: "text-positive" });
  if (c.plan === "stop") flags.push({ text: `Stop −${c.stop_pct}% hit first`, cls: "text-negative" });
  if (c.caller_sold_mins != null)
    flags.push({
      text: `Caller sold after ${mins(c.caller_sold_mins)}`,
      cls: c.caller_sold_mins <= 60 ? "text-warning" : "text-text-2",
      title: c.caller_sold_mins <= 60 ? "The caller sold within an hour of calling: careful, they may be selling to the people who followed" : "When the caller sold their own coins",
    });
  else if (c.caller_held) flags.push({ text: "Caller holds it", cls: "text-text-2", title: "The caller owned this coin when they called it and has not sold" });
  if (c.danger) flags.push({ text: `Kixo AI: Danger at call`, cls: "text-warning", title: `Kixo AI gave a ${Math.round((c.dump_chance ?? 0) * 100)}% chance of a fall to 30% within the hour when this was called` });

  return (
    <article className="flex flex-col gap-2 border-b border-border px-4 py-3 last:border-b-0">
      <header className="flex items-center gap-2 text-sm">
        <Link href={`/u/${handle}`} className="flex min-w-0 items-center gap-2 hover:text-text">
          <TraderAvatar handle={handle || "?"} size={24} src={c.avatar_url} />
          <span className="truncate text-text">{c.display_name || `@${handle}`}</span>
        </Link>
        {c.caller && <ScoreChip score={c.caller.score} calls={c.caller.calls} hitRate={c.caller.hit_rate} />}
        <span className="text-muted">called</span>
        {showCoin ? (
          <Link href={tokenHref(c.mint)} className="truncate font-medium text-text hover:text-emerald">
            {c.symbol || c.mint.slice(0, 4)}
          </Link>
        ) : null}
        <span className="ml-auto shrink-0 text-xs text-muted" title={new Date(c.created_at * 1000).toLocaleString()}>
          {ago(c.created_at)} ago
        </span>
      </header>

      <dl className="grid grid-cols-4 gap-2 font-mono text-xs tabular-nums">
        <Fig k="Called at" v={usd(c.entry_mc)} />
        <Fig k="Now" v={<span className={tone(c.x_now)}>{pctOfX(c.x_now)}</span>} sub={usd(c.now_mc)} />
        <Fig k="Highest" v={<span className={tone(c.peak_x)}>{xs(c.peak_x)}</span>} />
        <Fig k={c.x_24h != null ? "After 24h" : "After 1h"} v={<span className={tone(c.x_24h ?? c.x_1h)}>{pctOfX(c.x_24h ?? c.x_1h)}</span>} />
      </dl>

      {c.note && <p className="text-sm break-words text-text-2">{c.note}</p>}

      {(flags.length > 0 || c.target_x != null || c.stop_pct != null) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {flags.map((f) => (
            <span key={f.text} title={f.title} className={f.cls}>
              {f.text}
            </span>
          ))}
          {(c.target_x != null || c.stop_pct != null) && c.plan == null && (
            <span className="text-muted">
              Plan: {[c.target_x != null && `take profit at ${xs(c.target_x)}`, c.stop_pct != null && `stop at −${c.stop_pct}%`].filter(Boolean).join(", ")}
            </span>
          )}
        </div>
      )}
    </article>
  );
}

function Fig({ k, v, sub }: { k: string; v: React.ReactNode; sub?: string }) {
  return (
    <div className="min-w-0">
      <dt className="font-sans text-[11px] text-muted">{k}</dt>
      <dd className="truncate text-text">
        {v}
        {sub && <span className="ml-1 text-muted">{sub}</span>}
      </dd>
    </div>
  );
}
