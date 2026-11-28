"use client";
/* Callouts: the live calls (everyone, or the traders you follow), the callers' leaderboard
   by Kixo Caller Score, and your own calls with your record. Calls are made from a coin's
   trade page ("Call"). Every figure comes from the live market (gateway callouts.rs). */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Megaphone } from "lucide-react";
import { useAccount, openLogin } from "@/lib/account";
import { tokenHref } from "@/lib/open-token";
import { getFeed, getLeaders, getMine, mins, pctOfX, xs, type CallerPage, type CallerRecord, type Callout, type Leader } from "@/lib/callouts";
import { TraderAvatar } from "@/components/social/social-bits";
import { CallCard } from "./call-card";

type Tab = "calls" | "leaders" | "mine";
type Period = "24h" | "7d" | "30d";

const segment = (on: boolean) => `h-8 rounded-md px-3 text-sm transition-colors ${on ? "bg-surface-3 text-text" : "text-text-2 hover:text-text"}`;
const rate = (v: number | null) => (v == null ? "–" : `${Math.round(v * 100)}%`);

export function CalloutsBoard() {
  const [tab, setTab] = useState<Tab>("calls");
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-medium text-text">Callouts</h1>
          <p className="mt-1 max-w-2xl text-sm text-text-2">
            Traders call coins, and Kixo keeps the score from the live market: where each call was made, how high it went, whether it doubled before it halved, and whether the caller sold right after. To call a coin, open it and press Call
          </p>
        </div>
        <div className="flex rounded-lg border border-border p-0.5" role="tablist">
          {(
            [
              ["calls", "Calls"],
              ["leaders", "Leaderboard"],
              ["mine", "My calls"],
            ] as const
          ).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={segment(tab === k)}>
              {l}
            </button>
          ))}
        </div>
      </header>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0">
          {tab === "calls" && <Feed />}
          {tab === "leaders" && <Leaders />}
          {tab === "mine" && <Mine />}
        </div>
        <HowScored />
      </div>
    </div>
  );
}

function Feed() {
  const signedIn = useAccount().status === "signed-in";
  const [scope, setScope] = useState<"everyone" | "following">("everyone");
  const [items, setItems] = useState<Callout[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [more, setMore] = useState(true);

  const load = useCallback(
    (before?: number) =>
      getFeed(scope, before)
        .then((r) => {
          setErr(null);
          setMore(r.items.length >= 40);
          setItems((old) => (before && old ? [...old, ...r.items] : r.items));
        })
        .catch((e) => setErr(e instanceof Error ? e.message : "Could not load")),
    [scope],
  );
  useEffect(() => {
    void load();
    // Fresh figures every 20 seconds while the page is open.
    const id = setInterval(() => document.visibilityState === "visible" && void load(), 20_000);
    return () => clearInterval(id);
  }, [load]);

  return (
    <section className="rounded-xl border border-border bg-surface">
      <div className="flex items-center gap-1 border-b border-border px-3 py-2">
        {(["everyone", "following"] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => (k === "following" && !signedIn ? openLogin("/callouts") : (setItems(null), setScope(k)))}
            className={segment(scope === k)}
          >
            {k === "everyone" ? "Everyone" : "Following"}
          </button>
        ))}
      </div>
      {err && <p className="px-4 py-6 text-sm text-negative">{err}</p>}
      {!err && items == null && <p className="px-4 py-6 text-sm text-muted">Loading calls</p>}
      {items?.length === 0 && (
        <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
          <Megaphone size={20} strokeWidth={1.5} className="text-muted" />
          <p className="text-sm text-text-2">{scope === "following" ? "Nobody you follow has made a call yet" : "No calls yet"}</p>
          <p className="max-w-sm text-xs text-muted">
            {scope === "following" ? (
              <>
                Follow traders in <Link href="/community" className="text-text-2 hover:text-text">Community</Link> and their calls show here, and on your Telegram, Discord or Email
              </>
            ) : (
              "Open any coin and press Call to be the first"
            )}
          </p>
        </div>
      )}
      {items?.map((c) => <CallCard key={c.id} c={c} />)}
      {items && items.length > 0 && more && (
        <button type="button" onClick={() => void load(items[items.length - 1].id)} className="w-full border-t border-border py-2.5 text-sm text-text-2 hover:text-text">
          Older calls
        </button>
      )}
    </section>
  );
}

function Leaders() {
  const [period, setPeriod] = useState<Period>("7d");
  const [data, setData] = useState<{ min_calls: number; items: Leader[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    getLeaders(period)
      .then((r) => alive && (setData(r), setErr(null)))
      .catch((e) => alive && setErr(e instanceof Error ? e.message : "Could not load"));
    return () => {
      alive = false;
    };
  }, [period]);

  return (
    <section className="rounded-xl border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex gap-1">
          {(["24h", "7d", "30d"] as const).map((p) => (
            <button key={p} type="button" onClick={() => (setData(null), setPeriod(p))} className={segment(period === p)}>
              {p === "24h" ? "24 hours" : p === "7d" ? "7 days" : "30 days"}
            </button>
          ))}
        </div>
        {data && <span className="text-xs text-muted">At least {data.min_calls} calls to be ranked</span>}
      </div>
      {err && <p className="px-4 py-6 text-sm text-negative">{err}</p>}
      {!err && !data && <p className="px-4 py-6 text-sm text-muted">Loading</p>}
      {data?.items.length === 0 && <p className="px-4 py-10 text-center text-sm text-text-2">No caller has enough calls in this period yet</p>}
      {data && data.items.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="py-2 pl-4 font-normal">#</th>
                <th className="py-2 font-normal">Caller</th>
                <th className="py-2 text-right font-normal" title="Kixo Caller Score, 0 to 100">Score</th>
                <th className="py-2 text-right font-normal">Calls</th>
                <th className="py-2 text-right font-normal" title="Calls that doubled before they halved">2x first</th>
                <th className="py-2 text-right font-normal" title="The typical call's highest point after it was made">Typical high</th>
                <th className="py-2 text-right font-normal" title="The typical call 24 hours later">After 24h</th>
                <th className="py-2 text-right font-normal" title="Calls the caller sold within an hour">Sold soon</th>
                <th className="py-2 pr-4 text-right font-normal">Best call</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {data.items.map((l, i) => (
                <tr key={l.handle} className="border-b border-border last:border-b-0 hover:bg-surface-2">
                  <td className="py-2.5 pl-4 text-muted">{i + 1}</td>
                  <td className="py-2.5 font-sans">
                    <Link href={`/u/${l.handle}`} className="flex items-center gap-2 text-text hover:text-emerald">
                      <TraderAvatar handle={l.handle} size={24} src={l.avatar_url} />
                      <span className="truncate">{l.display_name || `@${l.handle}`}</span>
                    </Link>
                  </td>
                  <td className="py-2.5 text-right text-text">{l.score}</td>
                  <td className="py-2.5 text-right text-text-2">{l.calls}</td>
                  <td className="py-2.5 text-right text-text-2">{rate(l.hit_rate)}</td>
                  <td className="py-2.5 text-right text-text-2">{xs(l.median_peak_x)}</td>
                  <td className={`py-2.5 text-right ${l.median_x_24h == null ? "text-muted" : l.median_x_24h >= 1 ? "text-positive" : "text-negative"}`}>{pctOfX(l.median_x_24h)}</td>
                  <td className={`py-2.5 text-right ${l.sold_soon > 0 ? "text-warning" : "text-muted"}`}>{l.sold_soon}</td>
                  <td className="py-2.5 pr-4 text-right">
                    {l.best ? (
                      <Link href={tokenHref(l.best.mint)} className="text-text-2 hover:text-text">
                        <span className="font-sans">{l.best.symbol}</span> {xs(l.best.peak_x)}
                      </Link>
                    ) : (
                      "–"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Mine() {
  const signedIn = useAccount().status === "signed-in";
  const [page, setPage] = useState<CallerPage | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!signedIn) return;
    getMine()
      .then((p) => (setPage(p), setErr(null)))
      .catch((e) => setErr(e instanceof Error ? e.message : "Could not load"));
  }, [signedIn]);

  if (!signedIn)
    return (
      <section className="rounded-xl border border-border bg-surface px-4 py-10 text-center">
        <p className="text-sm text-text-2">Sign in to call coins and see your record</p>
        <button type="button" onClick={() => openLogin("/callouts")} className="mt-3 h-9 rounded-lg bg-text px-4 text-sm font-medium text-bg hover:opacity-90">
          Sign in
        </button>
      </section>
    );
  if (err) return <p className="rounded-xl border border-border bg-surface px-4 py-6 text-sm text-negative">{err}</p>;
  if (!page) return <p className="rounded-xl border border-border bg-surface px-4 py-6 text-sm text-muted">Loading</p>;
  const e = page.eligibility;

  return (
    <div className="flex flex-col gap-4">
      <section className="grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2">
        <RecordCard title="Last 30 days" r={page.record_30d} />
        <RecordCard title="All time" r={page.record_all} />
      </section>
      {e && (
        <p className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text-2">
          {e.can_call
            ? "You can call a coin now: open it and press Call"
            : e.next_at
              ? `Your next call opens in ${mins(e.wait_mins ?? 0)} (one every ${e.cooldown_hours} hours)`
              : e.reason}
          {!e.handle && (
            <Link href="/community" className="ml-2 text-text hover:text-emerald">
              Make your profile
            </Link>
          )}
        </p>
      )}
      <section className="rounded-xl border border-border bg-surface">
        {page.items.length === 0 ? <p className="px-4 py-10 text-center text-sm text-text-2">You have not called a coin yet</p> : page.items.map((c) => <CallCard key={c.id} c={c} />)}
      </section>
    </div>
  );
}

/** A caller's record: the score and what it is made of. */
export function RecordCard({ title, r }: { title: string; r: CallerRecord }) {
  return (
    <div className="bg-surface px-4 py-3">
      <div className="flex items-baseline justify-between">
        <p className="text-xs text-muted">{title}</p>
        <p className="text-xs text-muted">{r.calls} call{r.calls === 1 ? "" : "s"}</p>
      </div>
      <p className="mt-1 font-mono text-2xl text-text tabular-nums">
        {r.calls ? r.score : "–"}
        <span className="ml-1 font-sans text-xs text-muted">Caller Score</span>
      </p>
      <dl className="mt-2 grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
        <div>
          <dt className="font-sans text-[11px] text-muted">2x first</dt>
          <dd className="text-text">{rate(r.hit_rate)}</dd>
        </div>
        <div>
          <dt className="font-sans text-[11px] text-muted">Typical high</dt>
          <dd className="text-text">{xs(r.median_peak_x)}</dd>
        </div>
        <div>
          <dt className="font-sans text-[11px] text-muted">Sold soon</dt>
          <dd className={r.sold_soon > 0 ? "text-warning" : "text-text"}>{r.sold_soon}</dd>
        </div>
      </dl>
    </div>
  );
}

function HowScored() {
  return (
    <aside className="rounded-xl border border-border bg-surface px-4 py-3 text-xs leading-5 text-text-2">
      <p className="text-sm text-text">How calls are scored</p>
      <ul className="mt-2 flex flex-col gap-1.5">
        <li>The entry is the live market cap the moment the call is made. Nobody types it</li>
        <li>For 7 days Kixo follows the coin: the highest point, whether it doubled before it halved, and where it was after 1 hour and 24 hours</li>
        <li>A plan (take profit, stop) is optional. If given, the call shows which came first</li>
        <li>If the caller sells within an hour of calling, the call is marked and their score drops</li>
        <li>The Caller Score weighs 2x before halving most, then how high the typical call went, then how rarely calls halved first. One lucky call does not top the board</li>
        <li>One call every 6 hours, needs a public profile and 5 trades. Calls cannot be deleted</li>
      </ul>
    </aside>
  );
}
