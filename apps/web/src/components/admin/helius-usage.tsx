"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { adminFetch } from "@/lib/admin";

type Day = { day: number; rpc: number; ten: number; enhanced: number; stream_mb: number; credits: number };
type Reply = { today: number; days: Day[]; saver: boolean };

/** The plan's credits per month and the day the current key started (editable here, kept
 *  in this browser only: they only feed the estimate). */
const PLAN_KEY = "kixo-admin-helius-plan";
const DEFAULT_PLAN = { credits: 10_000_000, start: "2026-11-30" };

function loadPlan(): typeof DEFAULT_PLAN {
  try {
    const v = JSON.parse(localStorage.getItem(PLAN_KEY) ?? "null") as typeof DEFAULT_PLAN | null;
    return v && v.credits > 0 && /^\d{4}-\d{2}-\d{2}$/.test(v.start) ? v : DEFAULT_PLAN;
  } catch {
    return DEFAULT_PLAN;
  }
}

const n = (v: number) => Math.round(v).toLocaleString("en-US");
const short = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : n(v));
const dayLabel = (t: number) => new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Admin: how fast the Helius plan's credits go, from Kixo's own counts. */
export function HeliusUsage() {
  // `at`: when the numbers were read (seconds), for "today so far".
  const [data, setData] = useState<(Reply & { at: number }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Nothing using the plan renders before the first numbers arrive (in the browser).
  const [plan, setPlan] = useState(() => (typeof window === "undefined" ? DEFAULT_PLAN : loadPlan()));

  useEffect(() => {
    let alive = true;
    const load = () =>
      adminFetch<Reply>("/admin/helius-usage")
        .then((d) => alive && (setData({ ...d, at: Date.now() / 1000 }), setError(null)))
        .catch((e: Error) => alive && setError(e.message));
    load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const savePlan = (p: typeof DEFAULT_PLAN) => {
    setPlan(p);
    try {
      localStorage.setItem(PLAN_KEY, JSON.stringify(p));
    } catch {}
  };

  if (!data)
    return (
      <section className="rounded-xl border border-border bg-surface px-4 py-6 text-sm text-text-2">
        {error ?? <Loader2 size={16} strokeWidth={1.5} className="animate-spin text-muted" aria-label="Loading Helius usage" />}
      </section>
    );

  const start = Date.parse(`${plan.start}T00:00:00Z`) / 1000;
  const since = data.days.filter((d) => d.day >= start);
  const used = since.reduce((s, d) => s + d.credits, 0);
  // Average over whole days only (today is still running), else today so far.
  const full = since.filter((d) => d.day < data.today).slice(0, 7);
  const today = data.days.find((d) => d.day === data.today);
  const hoursToday = (data.at - data.today) / 3600;
  const perDay = full.length ? full.reduce((s, d) => s + d.credits, 0) / full.length : today && hoursToday > 1 ? (today.credits / hoursToday) * 24 : null;
  const left = Math.max(0, plan.credits - used);
  const daysLeft = perDay && perDay > 0 ? left / perDay : null;

  return (
    <section className="rounded-xl border border-border bg-surface">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-border px-4 py-3">
        <h2 className="text-sm font-medium text-text">Helius usage</h2>
        <span className="text-xs text-muted">Estimated from Kixo&apos;s own counts; the Helius dashboard is the real number</span>
        <span className={`ml-auto text-xs ${data.saver ? "text-warning" : "text-text-2"}`}>{data.saver ? "Saver on: live data on backup nodes" : "Saver waiting: someone is on the site"}</span>
      </header>
      <dl className="grid grid-cols-2 gap-px bg-border sm:grid-cols-4">
        <Stat label="Used since start" value={short(used)} sub={`of ${short(plan.credits)}`} />
        <Stat label="Left" value={short(left)} sub={`${((left / plan.credits) * 100).toFixed(1)}%`} />
        <Stat label="Per day" value={perDay != null ? short(perDay) : "—"} sub={full.length ? `average of ${full.length} full day${full.length === 1 ? "" : "s"}` : "from today so far"} />
        <Stat label="Lasts about" value={daysLeft != null ? `${Math.floor(daysLeft)} days` : "—"} sub={daysLeft != null ? `at this rate, from ${dayLabel(data.at)}` : "needs a few hours of data"} />
      </dl>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-xs">
          <thead className="text-muted">
            <tr className="border-b border-border">
              <th className="px-4 py-2 text-left font-normal">Day (UTC)</th>
              <th className="px-3 py-2 text-right font-normal">RPC calls</th>
              <th className="px-3 py-2 text-right font-normal">10-credit calls</th>
              <th className="px-3 py-2 text-right font-normal">Enhanced</th>
              <th className="px-3 py-2 text-right font-normal">Stream MB</th>
              <th className="px-4 py-2 text-right font-normal">Credits</th>
            </tr>
          </thead>
          <tbody className="font-mono tabular-nums text-text-2">
            {data.days.slice(0, 14).map((d) => (
              <tr key={d.day} className="border-b border-border last:border-0">
                <td className="px-4 py-1.5 font-sans text-text">
                  {dayLabel(d.day)}
                  {d.day === data.today && <span className="ml-1.5 text-muted">so far</span>}
                </td>
                <td className="px-3 py-1.5 text-right">{n(d.rpc)}</td>
                <td className="px-3 py-1.5 text-right">{n(d.ten)}</td>
                <td className="px-3 py-1.5 text-right">{n(d.enhanced)}</td>
                <td className="px-3 py-1.5 text-right">{d.stream_mb.toFixed(1)}</td>
                <td className="px-4 py-1.5 text-right text-text">{n(d.credits)}</td>
              </tr>
            ))}
            {data.days.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-4 text-center font-sans text-muted">
                  Counting started; the first numbers show within a minute
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <footer className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3 text-xs text-text-2">
        <label className="flex items-center gap-2">
          Plan credits
          <input
            type="number"
            min={1}
            value={plan.credits}
            onChange={(e) => Number(e.target.value) > 0 && savePlan({ ...plan, credits: Number(e.target.value) })}
            className="h-7 w-32 rounded-md border border-border bg-bg px-2 font-mono text-text outline-none focus:border-emerald/50"
          />
        </label>
        <label className="flex items-center gap-2">
          Key started
          <input
            type="date"
            value={plan.start}
            onChange={(e) => e.target.value && savePlan({ ...plan, start: e.target.value })}
            className="h-7 rounded-md border border-border bg-bg px-2 font-mono text-text outline-none focus:border-emerald/50"
          />
        </label>
        <span className="text-muted">Rates: RPC 1 credit, getProgramAccounts and DAS 10, Enhanced 100, stream 2 per 0.1 MB</span>
      </footer>
    </section>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="bg-surface px-4 py-3">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 font-mono text-lg text-text tabular-nums">{value}</dd>
      <dd className="text-[11px] text-muted">{sub}</dd>
    </div>
  );
}
