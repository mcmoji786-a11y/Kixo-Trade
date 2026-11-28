"use client";
/* Callouts: traders call coins and Kixo keeps the score from the live market.
   - The last 24 hours at a glance: calls, traders calling, how many doubled, the best call.
   - Calls: everyone's or the followed traders', newest or best of the week, as a dense
     table with each call's track (phones get cards).
   - Leaderboard by Kixo Caller Score, and the user's own calls and record.
   - At the side: call a coin by address, the user's standing, the coins most traders
     called today, the week's top callers and how calls are scored.
   Every figure comes from the gateway (callouts.rs). */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Megaphone } from "lucide-react";
import { useAccount, openLogin } from "@/lib/account";
import { usd } from "@/lib/gateway";
import { tokenHref } from "@/lib/open-token";
import { getFeed, getLeaders, getMine, getSummary, mins, pctOfX, xs, type CallerPage, type CallerRecord, type Callout, type FeedSort, type Leader, type Summary } from "@/lib/callouts";
import { TraderAvatar } from "@/components/social/social-bits";
import { TokenLogo } from "@/components/token/token-bits";
import { CallCard, CallTable } from "./call-card";

type Tab = "calls" | "leaders" | "mine";
type Period = "24h" | "7d" | "30d";

const seg = (on: boolean) => `h-7 rounded-md px-2.5 text-[13px] transition-colors ${on ? "bg-surface-3 text-text" : "text-text-2 hover:text-text"}`;
const rate = (v: number | null) => (v == null ? "–" : `${Math.round(v * 100)}%`);
const toneX = (x: number | null | undefined) => (x == null ? "text-muted" : x >= 1 ? "text-positive" : "text-negative");

export function CalloutsBoard() {
  const [tab, setTab] = useState<Tab>("calls");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [summaryErr, setSummaryErr] = useState<string | null>(null);

  useEffect(() => {
    const load = () =>
      getSummary()
        .then((s) => (setSummary(s), setSummaryErr(null)))
        .catch((e) => setSummaryErr(e instanceof Error ? e.message : "Could not load"));
    void load();
    const id = setInterval(() => document.visibilityState === "visible" && void load(), 30_000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 px-4 py-5 lg:px-6">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h1 className="text-xl font-medium text-text">Callouts</h1>
          <p className="mt-1 max-w-3xl text-sm text-text-2">Coins called by Kixo traders, each scored from the live market for 7 days. The entry is the market cap at the moment of the call, so no record can be dressed up</p>
        </div>
      </header>

      <Stats s={summary} err={summaryErr} />

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface">
          {tab === "calls" && <Feed tabs={<Tabs tab={tab} set={setTab} />} />}
          {tab === "leaders" && <Leaders tabs={<Tabs tab={tab} set={setTab} />} />}
          {tab === "mine" && <Mine tabs={<Tabs tab={tab} set={setTab} />} />}
        </section>

        <aside className="flex flex-col gap-4">
          <CallByAddress />
          <MyStanding />
          <HotCoins s={summary} />
          <TopCallers s={summary} onAll={() => setTab("leaders")} />
          <HowScored />
        </aside>
      </div>
    </div>
  );
}

/** Calls, Leaderboard, My calls: the start of each tab's toolbar. */
function Tabs({ tab, set }: { tab: Tab; set: (t: Tab) => void }) {
  return (
    <div className="flex rounded-lg border border-border p-0.5" role="tablist" aria-label="Callouts">
      {(
        [
          ["calls", "Calls"],
          ["leaders", "Leaderboard"],
          ["mine", "My calls"],
        ] as const
      ).map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => set(k)} className={seg(tab === k)}>
          {l}
        </button>
      ))}
    </div>
  );
}

/** A tab's toolbar: the tabs, then its own filters. */
function Toolbar({ tabs, children }: { tabs: React.ReactNode; children?: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">{tabs}{children}</div>;
}

/* ---------------- The last 24 hours ---------------- */

function Stats({ s, err }: { s: Summary | null; err: string | null }) {
  if (err) return <p className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-negative">{err}</p>;
  const share = s && s.calls_24h > 0 ? s.doubled_24h / s.calls_24h : null;
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border md:grid-cols-4">
      <Stat k="Calls, last 24 hours" v={s ? String(s.calls_24h) : "–"} />
      <Stat k="Traders calling" v={s ? String(s.callers_24h) : "–"} />
      <Stat k="Doubled since the call" v={s ? String(s.doubled_24h) : "–"} sub={share != null ? `${Math.round(share * 100)}% of today's calls` : undefined} />
      <Stat
        k="Best call today"
        v={
          s?.best_24h ? (
            <Link href={tokenHref(s.best_24h.mint)} className="hover:text-emerald">
              <span className="font-sans">{s.best_24h.symbol}</span> <span className={toneX(s.best_24h.peak_x)}>{xs(s.best_24h.peak_x)}</span>
            </Link>
          ) : (
            "–"
          )
        }
        sub={s?.best_24h?.handle ? `by @${s.best_24h.handle}` : undefined}
      />
    </dl>
  );
}

function Stat({ k, v, sub }: { k: string; v: React.ReactNode; sub?: string }) {
  return (
    <div className="bg-surface px-4 py-3">
      <dt className="text-xs text-muted">{k}</dt>
      <dd className="mt-1 truncate font-mono text-lg text-text tabular-nums">{v}</dd>
      <dd className="mt-0.5 h-4 truncate text-xs text-muted">{sub}</dd>
    </div>
  );
}

/* ---------------- Calls ---------------- */

function Feed({ tabs }: { tabs: React.ReactNode }) {
  const signedIn = useAccount().status === "signed-in";
  const [scope, setScope] = useState<"everyone" | "following">("everyone");
  const [sort, setSort] = useState<FeedSort>("new");
  const [items, setItems] = useState<Callout[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [more, setMore] = useState(true);

  const load = useCallback(
    (before?: number) =>
      getFeed(scope, before, sort)
        .then((r) => {
          setErr(null);
          setMore(sort === "new" && r.items.length >= 40);
          setItems((old) => (before && old ? [...old, ...r.items] : r.items));
        })
        .catch((e) => setErr(e instanceof Error ? e.message : "Could not load")),
    [scope, sort],
  );
  useEffect(() => {
    void load();
    // Fresh figures every 20 seconds while the page is open.
    const id = setInterval(() => document.visibilityState === "visible" && void load(), 20_000);
    return () => clearInterval(id);
  }, [load]);

  const pick = (s: "everyone" | "following") => (s === "following" && !signedIn ? openLogin("/callouts") : (setItems(null), setScope(s)));

  return (
    <>
      <Toolbar tabs={tabs}>
        <span className="hidden h-4 w-px bg-border sm:block" />
        <div className="flex gap-0.5">
          <button type="button" onClick={() => pick("everyone")} className={seg(scope === "everyone")}>
            Everyone
          </button>
          <button type="button" onClick={() => pick("following")} className={seg(scope === "following")}>
            Following
          </button>
        </div>
        <span className="hidden h-4 w-px bg-border sm:block" />
        <div className="flex gap-0.5">
          <button type="button" onClick={() => (setItems(null), setSort("new"))} className={seg(sort === "new")}>
            Newest
          </button>
          <button type="button" onClick={() => (setItems(null), setSort("top"))} className={seg(sort === "top")} title="Calls of the last 7 days by how high they went since">
            Best this week
          </button>
        </div>
        <span className="ml-auto hidden text-xs text-muted sm:inline">Updates every 20 seconds</span>
      </Toolbar>

      {err && <p className="px-4 py-6 text-sm text-negative">{err}</p>}
      {!err && items == null && <Loading />}
      {items?.length === 0 && (
        <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
          <Megaphone size={20} strokeWidth={1.5} className="text-muted" />
          <p className="text-sm text-text-2">{scope === "following" ? "Nobody you follow has made a call yet" : "No calls yet"}</p>
          <p className="max-w-sm text-xs text-muted">
            {scope === "following" ? (
              <>
                Follow traders in{" "}
                <Link href="/community" className="text-text-2 hover:text-text">
                  Community
                </Link>{" "}
                and their calls show here, and on your Telegram, Discord or Email
              </>
            ) : (
              "Open any coin and press Call, or paste a coin address at the side"
            )}
          </p>
        </div>
      )}
      {items && items.length > 0 && (
        <>
          <div className="hidden md:block">
            <CallTable items={items} />
          </div>
          <div className="md:hidden">
            {items.map((c) => (
              <CallCard key={c.id} c={c} />
            ))}
          </div>
          {more && (
            <button type="button" onClick={() => void load(items[items.length - 1].id)} className="w-full border-t border-border py-2.5 text-sm text-text-2 transition-colors hover:bg-surface-2 hover:text-text">
              Older calls
            </button>
          )}
        </>
      )}
    </>
  );
}

function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="flex h-12 items-center gap-3 border-b border-border px-4 last:border-b-0">
          <span className="size-6 rounded-full bg-surface-2" />
          <span className="h-3 w-32 rounded bg-surface-2" />
          <span className="ml-auto h-3 w-48 rounded bg-surface-2" />
        </div>
      ))}
    </div>
  );
}

/* ---------------- Leaderboard ---------------- */

function Leaders({ tabs }: { tabs: React.ReactNode }) {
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
    <>
      <Toolbar tabs={tabs}>
        <span className="hidden h-4 w-px bg-border sm:block" />
        <div className="flex gap-0.5">
          {(["24h", "7d", "30d"] as const).map((p) => (
            <button key={p} type="button" onClick={() => (setData(null), setPeriod(p))} className={seg(period === p)}>
              {p === "24h" ? "24 hours" : p === "7d" ? "7 days" : "30 days"}
            </button>
          ))}
        </div>
        {data && <span className="ml-auto hidden text-xs text-muted sm:inline">Ranked from {data.min_calls} calls in the period</span>}
      </Toolbar>
      {err && <p className="px-4 py-6 text-sm text-negative">{err}</p>}
      {!err && !data && <Loading />}
      {data?.items.length === 0 && <p className="px-4 py-12 text-center text-sm text-text-2">No trader has made {data.min_calls} calls in this period yet</p>}
      {data && data.items.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[52rem] text-[13px]">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="w-10 py-2 pl-4 font-normal">#</th>
                <th className="py-2 font-normal">Caller</th>
                <th className="py-2 font-normal" title="Kixo Caller Score, 0 to 100">
                  Score
                </th>
                <th className="py-2 text-right font-normal">Calls</th>
                <th className="py-2 text-right font-normal" title="Calls that doubled before they halved">
                  2x first
                </th>
                <th className="py-2 text-right font-normal" title="The typical call's highest point after it was made">
                  Typical high
                </th>
                <th className="py-2 text-right font-normal" title="The typical call 24 hours later">
                  After 24h
                </th>
                <th className="py-2 text-right font-normal" title="Calls the caller sold within an hour">
                  Sold soon
                </th>
                <th className="py-2 pr-4 text-right font-normal">Best call</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {data.items.map((l, i) => (
                <tr key={l.handle} className="border-b border-border last:border-b-0 hover:bg-surface-2">
                  <td className={`py-2.5 pl-4 ${i < 3 ? "text-text" : "text-muted"}`}>{i + 1}</td>
                  <td className="py-2.5 font-sans">
                    <Link href={`/u/${l.handle}`} className="flex items-center gap-2 text-text hover:text-emerald">
                      <TraderAvatar handle={l.handle} size={24} src={l.avatar_url} />
                      <span className="truncate">{l.display_name || `@${l.handle}`}</span>
                    </Link>
                  </td>
                  <td className="py-2.5">
                    <ScoreBar score={l.score} lead={i === 0} />
                  </td>
                  <td className="py-2.5 text-right text-text-2">{l.calls}</td>
                  <td className="py-2.5 text-right text-text-2">{rate(l.hit_rate)}</td>
                  <td className="py-2.5 text-right text-text-2">{xs(l.median_peak_x)}</td>
                  <td className={`py-2.5 text-right ${toneX(l.median_x_24h)}`}>{pctOfX(l.median_x_24h)}</td>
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
    </>
  );
}

/** The score with a thin bar out of 100; the leader's bar carries the accent. */
function ScoreBar({ score, lead = false }: { score: number; lead?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <span className="w-7 text-right text-text">{score}</span>
      <span className="h-1 w-16 overflow-hidden rounded-full bg-surface-3">
        <span className={`block h-full rounded-full ${lead ? "bg-emerald" : "bg-text-2/60"}`} style={{ width: `${Math.max(2, Math.min(100, score))}%` }} />
      </span>
    </span>
  );
}

/* ---------------- My calls ---------------- */

function useMine() {
  const signedIn = useAccount().status === "signed-in";
  const [page, setPage] = useState<CallerPage | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!signedIn) return;
    const load = () =>
      getMine()
        .then((p) => (setPage(p), setErr(null)))
        .catch((e) => setErr(e instanceof Error ? e.message : "Could not load"));
    void load();
    window.addEventListener("kixo:callout", load);
    return () => window.removeEventListener("kixo:callout", load);
  }, [signedIn]);
  return { signedIn, page, err };
}

function Mine({ tabs }: { tabs: React.ReactNode }) {
  return (
    <>
      <Toolbar tabs={tabs} />
      <MineBody />
    </>
  );
}

function MineBody() {
  const { signedIn, page, err } = useMine();
  if (!signedIn)
    return (
      <div className="px-4 py-12 text-center">
        <p className="text-sm text-text-2">Sign in to call coins and build your record</p>
        <button type="button" onClick={() => openLogin("/callouts")} className="mt-3 h-9 rounded-lg bg-text px-4 text-sm font-medium text-bg hover:opacity-90">
          Sign in
        </button>
      </div>
    );
  if (err) return <p className="px-4 py-6 text-sm text-negative">{err}</p>;
  if (!page) return <Loading />;
  return (
    <>
      <div className="grid gap-px border-b border-border bg-border sm:grid-cols-2">
        <RecordCard title="Last 30 days" r={page.record_30d} />
        <RecordCard title="All time" r={page.record_all} />
      </div>
      {page.items.length === 0 ? (
        <p className="px-4 py-12 text-center text-sm text-text-2">You have not called a coin yet</p>
      ) : (
        <>
          <div className="hidden md:block">
            <CallTable items={page.items} />
          </div>
          <div className="md:hidden">
            {page.items.map((c) => (
              <CallCard key={c.id} c={c} />
            ))}
          </div>
        </>
      )}
    </>
  );
}

/** A caller's record: the score and what it is made of. */
export function RecordCard({ title, r }: { title: string; r: CallerRecord }) {
  return (
    <div className="bg-surface px-4 py-3">
      <div className="flex items-baseline justify-between">
        <p className="text-xs text-muted">{title}</p>
        <p className="text-xs text-muted">
          {r.calls} call{r.calls === 1 ? "" : "s"}
        </p>
      </div>
      <p className="mt-1 font-mono text-2xl text-text tabular-nums">
        {r.calls ? r.score : "–"}
        <span className="ml-1.5 font-sans text-xs text-muted">Caller Score</span>
      </p>
      <dl className="mt-2 grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
        <Mini k="2x first" v={rate(r.hit_rate)} />
        <Mini k="Typical high" v={xs(r.median_peak_x)} />
        <Mini k="Sold soon" v={String(r.sold_soon)} warn={r.sold_soon > 0} />
      </dl>
    </div>
  );
}

function Mini({ k, v, warn = false }: { k: string; v: string; warn?: boolean }) {
  return (
    <div>
      <dt className="font-sans text-[11px] text-muted">{k}</dt>
      <dd className={warn ? "text-warning" : "text-text"}>{v}</dd>
    </div>
  );
}

/* ---------------- Side ---------------- */

function Panel({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
        <h2 className="text-sm text-text">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Paste a coin address: opens the coin with the call form open. */
function CallByAddress() {
  const router = useRouter();
  const signedIn = useAccount().status === "signed-in";
  const [text, setText] = useState("");
  const mint = text.trim().split(/[/?#\s]/).filter(Boolean).find((p) => MINT.test(p)) ?? null;
  const go = () => {
    if (!mint) return;
    if (!signedIn) return openLogin(`/token/${mint}?call=1`);
    router.push(`/token/${mint}?call=1`);
  };
  return (
    <Panel title="Call a coin">
      <form
        className="flex flex-col gap-2 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Paste a coin address or link"
          aria-label="Coin address"
          spellCheck={false}
          className="h-9 rounded-lg border border-border bg-bg px-3 font-mono text-xs text-text outline-none placeholder:font-sans placeholder:text-muted focus:border-emerald/50"
        />
        <button type="submit" disabled={!mint} className="h-9 rounded-lg bg-text text-sm font-medium text-bg transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:bg-surface-3 disabled:text-muted">
          Open and call
        </button>
        <p className="text-xs text-muted">Or open any coin and press Call in its header</p>
      </form>
    </Panel>
  );
}

function MyStanding() {
  const { signedIn, page } = useMine();
  if (!signedIn || !page) return null;
  const e = page.eligibility;
  const r = page.record_30d;
  return (
    <Panel title="Your record, 30 days">
      <div className="flex items-end justify-between gap-3 px-4 pt-3">
        <p className="font-mono text-2xl text-text tabular-nums">
          {r.calls ? r.score : "–"}
          <span className="ml-1.5 font-sans text-xs text-muted">Score</span>
        </p>
        <p className="pb-1 text-xs text-muted">
          {r.calls} call{r.calls === 1 ? "" : "s"} · {rate(r.hit_rate)} 2x first
        </p>
      </div>
      <p className="px-4 pt-2 pb-3 text-xs text-text-2">
        {!e ? null : e.can_call ? (
          <span className="text-positive">You can call a coin now</span>
        ) : e.next_at ? (
          `Next call in ${mins(e.wait_mins ?? 0)}`
        ) : (
          <>
            {e.reason}
            {!e.handle && (
              <Link href="/community" className="ml-1 text-text hover:text-emerald">
                Make your profile
              </Link>
            )}
          </>
        )}
      </p>
    </Panel>
  );
}

function HotCoins({ s }: { s: Summary | null }) {
  return (
    <Panel title="Most called today">
      {!s ? (
        <p className="px-4 py-3 text-xs text-muted">Loading</p>
      ) : s.hot.length === 0 ? (
        <p className="px-4 py-3 text-xs text-muted">No calls in the last 24 hours</p>
      ) : (
        <ul>
          {s.hot.map((h) => (
            <li key={h.mint}>
              <Link href={tokenHref(h.mint)} className="flex h-11 items-center gap-2.5 border-b border-border px-4 text-[13px] transition-colors last:border-b-0 hover:bg-surface-2">
                <TokenLogo src={h.image} symbol={h.symbol} size={24} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-text">{h.symbol}</span>
                  <span className="block text-[11px] text-muted">
                    {h.callers} trader{h.callers === 1 ? "" : "s"} · first at {usd(h.first_mc)}
                  </span>
                </span>
                <span className={`font-mono text-xs tabular-nums ${toneX(h.x_since_first)}`} title="Since the first call">
                  {pctOfX(h.x_since_first)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function TopCallers({ s, onAll }: { s: Summary | null; onAll: () => void }) {
  return (
    <Panel
      title="Top callers this week"
      action={
        <button type="button" onClick={onAll} className="text-xs text-text-2 hover:text-text">
          Leaderboard
        </button>
      }
    >
      {!s ? (
        <p className="px-4 py-3 text-xs text-muted">Loading</p>
      ) : s.top_callers.length === 0 ? (
        <p className="px-4 py-3 text-xs text-muted">Ranked from 3 calls in 7 days. Nobody yet</p>
      ) : (
        <ol>
          {s.top_callers.map((l, i) => (
            <li key={l.handle}>
              <Link href={`/u/${l.handle}`} className="flex h-10 items-center gap-2.5 border-b border-border px-4 text-[13px] transition-colors last:border-b-0 hover:bg-surface-2">
                <span className="w-3 font-mono text-xs text-muted tabular-nums">{i + 1}</span>
                <TraderAvatar handle={l.handle} size={20} src={l.avatar_url} />
                <span className="min-w-0 flex-1 truncate text-text">{l.display_name || `@${l.handle}`}</span>
                <span className="font-mono text-xs text-text tabular-nums">{l.score}</span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

function HowScored() {
  return (
    <details className="group rounded-xl border border-border bg-surface">
      <summary className="flex h-10 cursor-pointer list-none items-center justify-between px-4 text-sm text-text">
        How calls are scored
        <span className="text-xs text-muted group-open:hidden">Show</span>
        <span className="hidden text-xs text-muted group-open:inline">Hide</span>
      </summary>
      <ul className="flex flex-col gap-1.5 border-t border-border px-4 py-3 text-xs leading-5 text-text-2">
        <li>The entry is the live market cap the moment the call is made. Nobody types it</li>
        <li>For 7 days Kixo follows the coin: lowest and highest, whether it doubled before it halved, and where it was after 1 hour and 24 hours</li>
        <li>On the track, the tick is where it was called and the dot is where it is now</li>
        <li>A plan (take profit, stop) is optional. If given, the call shows which came first</li>
        <li>Selling within an hour of calling marks the call and lowers the caller&apos;s score</li>
        <li>The Caller Score weighs 2x before halving most, then the typical high, then how rarely calls halved. One lucky call does not top the board</li>
        <li>One call every 6 hours, with a public profile and 5 trades. Calls cannot be deleted</li>
      </ul>
    </details>
  );
}
