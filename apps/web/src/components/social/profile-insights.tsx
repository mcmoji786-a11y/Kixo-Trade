"use client";
/* A trader's hours and the owner's reach: results hour by hour (bars up for profit,
   down for loss), and for the owner only, how many people saw their profile and posts.
   Viewers are counted, never named. */
import { useEffect, useState } from "react";
import { BarChart3, Eye, Heart, MessageCircle, Repeat2 } from "lucide-react";
import { getHourly, getInsights, money, type Hourly, type Insights } from "@/lib/social";

const signed = (v: number) => `${v >= 0 ? "+" : "−"}${money(Math.abs(v))}`;
const hourLabel = (unix: number) => new Date(unix * 1000).toLocaleTimeString("en-US", { hour: "numeric" });

export function useHourly(handle: string, hours = 24) {
  const [data, setData] = useState<{ key: string; h: Hourly } | null>(null);
  const key = `${handle}:${hours}`;
  useEffect(() => {
    let alive = true;
    const load = () =>
      getHourly(handle, hours)
        .then((h) => alive && setData({ key, h }))
        .catch(() => {});
    void load();
    const id = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [handle, hours, key]);
  return data?.key === key ? data.h : null;
}

/** Bars per hour around a zero line: green above for profit, red below for loss. When
 *  amounts are hidden, the bars are the number of closed trades (wins in green). */
export function HourBars({ h, tall = false }: { h: Hourly; tall?: boolean }) {
  const hidden = h.hidden_amounts;
  const vals = h.hours.map((r) => (hidden ? r.trades : (r.realized_usd ?? 0)));
  const max = Math.max(1e-9, ...vals.map(Math.abs));
  const height = tall ? 160 : 72;
  const every = h.hours.length > 48 ? 24 : 6;
  return (
    <div>
      <div className="relative flex items-stretch gap-[2px]" style={{ height }}>
        {!hidden && <span className="absolute inset-x-0 top-1/2 h-px bg-border" aria-hidden="true" />}
        {h.hours.map((r, i) => {
          const v = vals[i];
          const frac = Math.abs(v) / max;
          const title = `${hourLabel(r.hour)}: ${hidden ? `${r.trades} closed, ${r.wins} won` : r.trades ? `${signed(r.realized_usd ?? 0)}, ${r.trades} closed` : "no closed trades"}`;
          return (
            <span key={r.hour} title={title} className="group relative flex-1">
              <span className="absolute inset-0 rounded-sm transition-colors group-hover:bg-surface-2" />
              {hidden ? (
                <span className="grow-y absolute bottom-0 inset-x-0 rounded-t-sm bg-text-2/50" style={{ height: `${frac * 100}%` }}>
                  <span className="absolute bottom-0 inset-x-0 rounded-t-sm bg-positive" style={{ height: r.trades ? `${(r.wins / r.trades) * 100}%` : 0 }} />
                </span>
              ) : v > 0 ? (
                <span className="grow-y absolute inset-x-0 bottom-1/2 rounded-t-sm bg-positive" style={{ height: `${Math.max(frac * 50, 2)}%` }} />
              ) : v < 0 ? (
                <span className="grow-y-down absolute inset-x-0 top-1/2 rounded-b-sm bg-negative" style={{ height: `${Math.max(frac * 50, 2)}%` }} />
              ) : null}
            </span>
          );
        })}
      </div>
      <div className="mt-1.5 flex justify-between font-mono text-[10px] text-muted">
        {h.hours
          .filter((_, i) => i % every === 0)
          .map((r) => (
            <span key={r.hour}>{hourLabel(r.hour)}</span>
          ))}
        <span>Now</span>
      </div>
    </div>
  );
}

/** The last 24 hours in the side column. */
export function LastDayCard({ handle, onMore }: { handle: string; onMore: () => void }) {
  const h = useHourly(handle, 24);
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="flex items-baseline justify-between border-b border-border px-4 py-3">
        <h2 className="text-sm font-medium text-text">Last 24 hours</h2>
        {h && (
          <span className={`font-mono text-sm tabular-nums ${h.realized_usd == null || h.trades === 0 ? "text-text-2" : h.realized_usd >= 0 ? "text-positive" : "text-negative"}`}>
            {h.trades === 0 ? "No trades" : h.realized_usd == null ? `${h.wins}/${h.trades} won` : signed(h.realized_usd)}
          </span>
        )}
      </div>
      <div className="px-4 py-3">{h ? <HourBars h={h} /> : <div className="h-[88px] animate-pulse rounded-lg bg-surface-2/60" />}</div>
      <button type="button" onClick={onMore} className="w-full border-t border-border py-2.5 text-xs text-text-2 transition-colors hover:text-text">
        Hour by hour
      </button>
    </section>
  );
}

/** The owner's reach: profile views (7 and 30 days, 14 days as bars) and their posts'
 *  views, likes, replies and reposts. */
export function InsightsCard() {
  const [d, setD] = useState<Insights | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    getInsights()
      .then(setD)
      .catch((e) => setErr(e instanceof Error ? e.message : "Could not load"));
  }, []);
  const max = Math.max(1, ...(d?.by_day ?? []).map((x) => x.views));
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-medium text-text">
          <BarChart3 size={16} strokeWidth={1.75} className="text-emerald" />
          Your insights
        </h2>
        <span className="text-[11px] text-muted">Only you see this</span>
      </div>
      {err ? (
        <p className="px-4 py-4 text-xs text-text-2">{/not set up|migration/i.test(err) ? "Views open after Kixo's database update (migration 0027)" : err}</p>
      ) : !d ? (
        <div className="m-4 h-32 animate-pulse rounded-lg bg-surface-2/60" />
      ) : (
        <div className="px-4 py-4">
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="font-mono text-3xl text-text tabular-nums">{d.profile_views_7d.toLocaleString()}</p>
              <p className="text-xs text-text-2">Profile views, 7 days</p>
            </div>
            <p className="text-right text-xs text-text-2">
              <span className="font-mono text-sm text-text tabular-nums">{d.profile_views_30d.toLocaleString()}</span>
              <br />
              in 30 days
            </p>
          </div>
          <div className="mt-3 flex h-12 items-end gap-1" aria-label="Profile views, last 14 days">
            {d.by_day.map((x, i) => (
              <span
                key={x.day}
                title={`${new Date(x.day * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })}: ${x.views} view${x.views === 1 ? "" : "s"}`}
                className={`grow-y flex-1 rounded-t-sm ${i === d.by_day.length - 1 ? "bg-emerald" : "bg-text-2/35"}`}
                style={{ height: `${Math.max(4, (x.views / max) * 100)}%` }}
              />
            ))}
          </div>
          <dl className="mt-4 grid grid-cols-4 gap-2 border-t border-border pt-3 text-center">
            {(
              [
                [Eye, d.post_views, "Post views"],
                [Heart, d.post_likes, "Likes"],
                [MessageCircle, d.post_replies, "Replies"],
                [Repeat2, d.post_reposts, "Reposts"],
              ] as const
            ).map(([Icon, n, label]) => (
              <div key={label} title={label}>
                <dt className="flex justify-center text-text-2">
                  <Icon size={15} strokeWidth={1.75} />
                </dt>
                <dd className="mt-1 font-mono text-sm text-text tabular-nums">{n.toLocaleString()}</dd>
                <dd className="text-[10px] text-muted">{label}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  );
}
