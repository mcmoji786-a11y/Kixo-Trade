"use client";
/* Community: who you are here (a profile header like a social app's), the traders as
   cards, one feed of their demo trades and coin calls, the leaderboard and all of Solana.
   Only demo trades and calls of public profiles appear (gateway social.rs, callouts.rs).
   Wide screens: the lists on the left, this week's top traders and callers on the right. */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Megaphone, Users } from "lucide-react";
import { useAccount, openLogin } from "@/lib/account";
import { useFeatures } from "@/lib/features";
import { getFeed, getLeaders, getMe, getTrader, money, PROFILE_EVENT, type Leader, type SocialTrade, type TraderProfile, type TraderStats } from "@/lib/social";
import { getFeed as getCalls, getLeaders as getCallLeaders, getMine, type Callout, type CallerRecord, type Leader as CallLeader } from "@/lib/callouts";
import { FollowButton, TradeLine, TraderAvatar } from "./social-bits";
import { GenBanner } from "./gen-art";
import { EditProfileDialog, ProfileLinks } from "./profile-links";
import { FollowCounts, TradersTab } from "./people";
import { ChainTrades } from "./chain-trades";
import { CallCard } from "@/components/callouts/call-card";
import { PostsFeed } from "./posts/posts-feed";

type Me = { profile: TraderProfile | null; followers: number; following: number; following_handles: string[] };
type Tab = "foryou" | "traders" | "feed" | "chain" | "leaders";

const segment = (on: boolean) => `h-8 rounded-md px-3 text-sm transition-colors ${on ? "bg-surface-3 text-text" : "text-text-2 hover:text-text"}`;
const signedMoney = (v: number) => `${v >= 0 ? "+" : "−"}${money(Math.abs(v))}`;

export function CommunityBoard() {
  const auth = useAccount();
  const signedIn = auth.status === "signed-in";
  const [me, setMe] = useState<Me | null>(null);
  const [setupErr, setSetupErr] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<Tab | null>(null);
  const postsOn = useFeatures().posts;

  const loadMe = useCallback(() => {
    if (!signedIn) return;
    getMe()
      .then((m) => (setMe(m), setSetupErr(null)))
      .catch((e) => setSetupErr(e instanceof Error ? e.message : "Could not load"));
  }, [signedIn]);
  useEffect(() => {
    loadMe();
    // The username popup (or any other place) changed the profile.
    window.addEventListener(PROFILE_EVENT, loadMe);
    return () => window.removeEventListener(PROFILE_EVENT, loadMe);
  }, [loadMe]);
  // For You first; without posts, following nobody yet starts on Traders, to find people.
  const shown: Tab = tab === "foryou" && !postsOn ? "traders" : (tab ?? (postsOn ? "foryou" : me && me.following > 0 ? "feed" : "traders"));
  const following = new Set(me?.following_handles ?? []);

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-text">Community</h1>
        <p className="mt-1 max-w-2xl text-sm text-text-2">Kixo traders, their real demo results and their coin calls. Follow the ones who win and copy them</p>
      </div>

      <YouHero signedIn={signedIn} me={me} setupErr={setupErr} onEdit={() => setEditing(true)} />
      {me?.profile && editing && <EditProfileDialog profile={me.profile} onClose={() => setEditing(false)} onSaved={() => (setEditing(false), loadMe())} />}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="no-scrollbar flex gap-1 overflow-x-auto border-b border-border" role="tablist">
            {(
              [
                ...(postsOn ? ([["foryou", "For you"]] as const) : []),
                ["traders", "Traders"],
                ["feed", "Trades & calls"],
                ["leaders", "Leaderboard"],
                ["chain", "All Solana"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={shown === k}
                onClick={() => setTab(k)}
                className={`-mb-px h-11 shrink-0 border-b-2 px-3 text-sm transition-colors ${shown === k ? "border-emerald text-text" : "border-transparent text-text-2 hover:text-text"}`}
              >
                {label}
              </button>
            ))}
          </div>
          {shown === "foryou" ? <PostsFeed /> : shown === "traders" ? <TradersTab onFollow={loadMe} /> : shown === "feed" ? <Feed signedIn={signedIn} hasFollows={(me?.following ?? 0) > 0} /> : shown === "chain" ? <ChainTrades /> : <Leaders following={following} />}
        </div>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-16 lg:self-start">
          <TopThisWeek following={following} onAll={() => setTab("leaders")} />
          <TopCallers />
        </aside>
      </div>
    </section>
  );
}

/** You, the way others see you: banner, picture, name, counts, your month and your
 *  Caller Score, with the way to your page. Signed out: an invitation. */
function YouHero({ signedIn, me, setupErr, onEdit }: { signedIn: boolean; me: Me | null; setupErr: string | null; onEdit: () => void }) {
  const calloutsOn = useFeatures().callouts;
  const handle = me?.profile?.handle;
  const [month, setMonth] = useState<{ handle: string; stats: TraderStats; hidden: boolean } | null>(null);
  const [record, setRecord] = useState<{ handle: string; r: CallerRecord } | null>(null);
  useEffect(() => {
    if (!handle) return;
    let alive = true;
    getTrader(handle)
      .then((t) => alive && setMonth({ handle, stats: t.stats.d30, hidden: !!t.hidden_amounts }))
      .catch(() => {});
    if (calloutsOn)
      getMine()
        .then((m) => alive && setRecord({ handle, r: m.record_30d }))
        .catch(() => {});
    return () => {
      alive = false;
    };
  }, [handle, calloutsOn]);

  if (!signedIn) {
    return (
      <section className="relative overflow-hidden rounded-2xl border border-border bg-surface">
        <div className="h-28 sm:h-36">
          <GenBanner seed="kixo-community" />
        </div>
        <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-lg font-medium text-text">Join the Kixo community</p>
            <p className="mt-1 text-sm text-text-2">Get your own profile, follow traders, call coins and copy the ones who win on your demo account</p>
          </div>
          <button type="button" onClick={() => openLogin("/community")} className="h-10 shrink-0 rounded-lg bg-text px-5 text-sm font-medium text-bg hover:opacity-90">
            Sign in
          </button>
        </div>
      </section>
    );
  }
  if (setupErr) return <p className="rounded-2xl border border-border bg-surface p-5 text-sm text-text-2">{/not set up/i.test(setupErr) ? "Community opens soon" : setupErr}</p>;
  if (!me?.profile) return <div className="h-64 animate-pulse rounded-2xl border border-border bg-surface" />;
  const p = me.profile;
  const st = month?.handle === p.handle ? month.stats : null;
  const rec = record?.handle === p.handle ? record.r : null;
  const pnl = st?.realized_usd ?? null;
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="relative h-28 bg-surface-2 sm:h-40">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {p.banner_url ? <img src={p.banner_url} alt="" className="h-full w-full object-cover" /> : <GenBanner seed={p.handle} />}
      </div>
      <div className="flex flex-col gap-5 px-5 pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <span className="-mt-12 inline-block rounded-full ring-4 ring-surface sm:-mt-14">
            <TraderAvatar handle={p.handle} src={p.avatar_url} size={104} tone={st && st.trades > 0 && pnl != null ? (pnl >= 0 ? "up" : "down") : null} />
          </span>
          <h2 className="mt-3 truncate text-xl font-semibold text-text">{p.display_name || `@${p.handle}`}</h2>
          <p className="font-mono text-sm text-muted">
            @{p.handle}
            {!p.public && " · private"}
          </p>
          {p.bio && <p className="mt-2 max-w-xl text-sm whitespace-pre-line text-text-2">{p.bio}</p>}
          <p className="mt-2 text-sm text-text-2">
            <FollowCounts handle={p.handle} followers={me.followers} following={me.following} />
          </p>
          <div className="mt-3">
            <ProfileLinks p={p} />
          </div>
        </div>
        <div className="flex flex-col gap-4 lg:items-end">
          <dl className="flex gap-6 font-mono tabular-nums">
            <HeroStat k="30 days" v={st && st.trades > 0 ? (pnl != null ? signedMoney(pnl) : "Hidden") : "—"} tone={pnl == null || !st?.trades ? "" : pnl >= 0 ? "text-positive" : "text-negative"} />
            <HeroStat k="Won" v={st && st.trades > 0 ? `${st.win_rate}%` : "—"} />
            <HeroStat k="Closed trades" v={st ? String(st.trades) : "—"} />
            {calloutsOn && <HeroStat k="Caller Score" v={rec && rec.calls > 0 ? String(rec.score) : "—"} />}
          </dl>
          <div className="flex gap-2">
            <Link href={`/u/${p.handle}`} className="flex h-9 items-center rounded-lg bg-text px-4 text-sm font-medium text-bg hover:opacity-90">
              Your page
            </Link>
            <button type="button" onClick={onEdit} className="h-9 rounded-lg border border-border px-4 text-sm text-text hover:bg-surface-2">
              Edit profile
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

function HeroStat({ k, v, tone = "" }: { k: string; v: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <dt className="font-sans text-xs text-muted">{k}</dt>
      <dd className={`mt-0.5 text-lg ${tone || "text-text"}`}>{v}</dd>
    </div>
  );
}

/** This week's five best traders, a short way into the leaderboard. */
function TopThisWeek({ following, onAll }: { following: Set<string>; onAll: () => void }) {
  const [rows, setRows] = useState<Leader[] | null>(null);
  useEffect(() => {
    let alive = true;
    getLeaders("7d")
      .then((r) => alive && setRows(r.leaders.filter((l) => l.realized_usd == null || l.realized_usd > 0).slice(0, 5)))
      .catch(() => alive && setRows([]));
    return () => {
      alive = false;
    };
  }, []);
  if (!rows || rows.length === 0) return null;
  return (
    <section className="rounded-xl border border-border bg-surface">
      <div className="flex items-baseline justify-between border-b border-border px-4 py-3">
        <h2 className="text-sm font-medium text-text">Top traders this week</h2>
        <button type="button" onClick={onAll} className="text-xs text-text-2 hover:text-text">
          See all
        </button>
      </div>
      <ol className="divide-y divide-border">
        {rows.map((r, i) => (
          <li key={r.handle} className="flex items-center gap-3 px-4 py-2.5">
            <span className="w-4 font-mono text-xs text-muted">{i + 1}</span>
            <Link href={`/u/${r.handle}`} className="flex min-w-0 flex-1 items-center gap-2.5">
              <TraderAvatar handle={r.handle} src={r.avatar_url} size={32} />
              <span className="min-w-0 truncate text-sm text-text hover:underline">{r.display_name || `@${r.handle}`}</span>
            </Link>
            <span className="font-mono text-sm text-positive">{r.realized_usd != null ? signedMoney(r.realized_usd) : `${r.win_rate}%`}</span>
            {!following.has(r.handle) && <span className="sr-only">Not followed</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** This week's best callers by Kixo Caller Score. */
function TopCallers() {
  const on = useFeatures().callouts;
  const [rows, setRows] = useState<CallLeader[] | null>(null);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    getCallLeaders("7d")
      .then((r) => alive && setRows(r.items.slice(0, 5)))
      .catch(() => alive && setRows([]));
    return () => {
      alive = false;
    };
  }, [on]);
  if (!on || !rows || rows.length === 0) return null;
  return (
    <section className="rounded-xl border border-border bg-surface">
      <div className="flex items-baseline justify-between border-b border-border px-4 py-3">
        <h2 className="text-sm font-medium text-text">Top callers this week</h2>
        <Link href="/callouts" className="text-xs text-text-2 hover:text-text">
          Callouts
        </Link>
      </div>
      <ol className="divide-y divide-border">
        {rows.map((r, i) => (
          <li key={r.handle} className="flex items-center gap-3 px-4 py-2.5">
            <span className="w-4 font-mono text-xs text-muted">{i + 1}</span>
            <Link href={`/u/${r.handle}`} className="flex min-w-0 flex-1 items-center gap-2.5">
              <TraderAvatar handle={r.handle} src={r.avatar_url} size={32} />
              <span className="min-w-0">
                <span className="block truncate text-sm text-text hover:underline">{r.display_name || `@${r.handle}`}</span>
                <span className="block truncate text-xs text-muted">
                  {r.calls} calls{r.best ? ` · best ${r.best.symbol} ${r.best.peak_x.toFixed(1)}x` : ""}
                </span>
              </span>
            </Link>
            <span className="font-mono text-sm text-text" title="Kixo Caller Score">
              {r.score}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

type Post = { kind: "trade"; at: number; t: SocialTrade } | { kind: "call"; at: number; c: Callout };
type Show = "all" | "trades" | "calls";

/** One feed of what traders do: their demo trades and their coin calls, newest first. */
function Feed({ signedIn, hasFollows }: { signedIn: boolean; hasFollows: boolean }) {
  const calloutsOn = useFeatures().callouts;
  const [scope, setScope] = useState<"following" | "everyone">(signedIn && hasFollows ? "following" : "everyone");
  const [show, setShow] = useState<Show>("all");
  const [trades, setTrades] = useState<SocialTrade[] | null>(null);
  const [calls, setCalls] = useState<Callout[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [more, setMore] = useState(true);

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const r = await getFeed(scope);
        if (stop) return;
        // New trades on top; older pages already loaded stay.
        setTrades((cur) => {
          const ids = new Set(r.items.map((t) => t.id));
          return [...r.items, ...(cur ?? []).filter((t) => !ids.has(t.id) && t.id < (r.items.at(-1)?.id ?? 0))];
        });
        setErr(null);
        setNow(Date.now());
      } catch (e) {
        if (!stop) setErr(e instanceof Error ? e.message : "Could not load");
      }
    };
    void load();
    const id = setInterval(load, 5_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [scope]);

  useEffect(() => {
    if (!calloutsOn) return;
    let stop = false;
    const load = () =>
      getCalls(scope)
        .then((r) => !stop && setCalls(r.items))
        .catch(() => {});
    void load();
    const id = setInterval(load, 20_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [scope, calloutsOn]);

  const older = async () => {
    const last = trades?.at(-1)?.id;
    if (!last) return;
    const r = await getFeed(scope, last);
    setMore(r.items.length > 0);
    setTrades((cur) => [...(cur ?? []), ...r.items]);
  };

  // Calls older than the oldest trade loaded wait for "Older" so the order stays true.
  const oldestTrade = trades && trades.length >= 50 ? Date.parse(trades.at(-1)!.ts) / 1000 : 0;
  const posts: Post[] = [
    ...(show === "calls" ? [] : (trades ?? []).map((t): Post => ({ kind: "trade", at: Date.parse(t.ts) / 1000, t }))),
    ...(show === "trades" || !calloutsOn ? [] : calls.filter((c) => show === "calls" || c.created_at >= oldestTrade).map((c): Post => ({ kind: "call", at: c.created_at, c }))),
  ].sort((a, b) => b.at - a.at);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1 rounded-lg border border-border p-0.5" role="group" aria-label="Whose posts">
          {(
            [
              ["following", "Following"],
              ["everyone", "Everyone"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => (k === "following" && !signedIn ? openLogin("/community") : (setTrades(null), setCalls([]), setMore(true), setScope(k)))}
              aria-pressed={scope === k}
              className={segment(scope === k)}
            >
              {label}
            </button>
          ))}
        </div>
        {calloutsOn && (
          <div className="flex gap-1 rounded-lg border border-border p-0.5" role="group" aria-label="What to show">
            {(
              [
                ["all", "All"],
                ["trades", "Trades"],
                ["calls", "Calls"],
              ] as const
            ).map(([k, label]) => (
              <button key={k} type="button" onClick={() => setShow(k)} aria-pressed={show === k} className={segment(show === k)}>
                {label}
              </button>
            ))}
          </div>
        )}
        <span className="text-xs text-muted">Live, demo trades and calls by Kixo traders</span>
      </div>
      <section className="overflow-hidden rounded-xl border border-border bg-surface">
        {err ? (
          <p className="px-6 py-10 text-center text-sm text-muted">{/not set up/i.test(err) ? "Community opens soon" : err}</p>
        ) : !trades ? (
          <p className="px-6 py-10 text-center text-sm text-muted">Loading</p>
        ) : posts.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
            {show === "calls" ? <Megaphone size={20} strokeWidth={1.5} className="text-muted" /> : <Users size={20} strokeWidth={1.5} className="text-muted" />}
            <p className="text-sm text-text-2">
              {scope === "following" ? "Nothing yet from the traders you follow" : show === "calls" ? "No calls yet. Call a coin from its trade page" : "No public trades yet. Make your profile and be the first"}
            </p>
            {scope === "following" && <p className="text-xs text-muted">Find people in the Traders tab and follow them</p>}
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {posts.map((p) =>
              p.kind === "trade" ? (
                <TradeLine key={`t${p.t.id}`} t={p.t} now={now} />
              ) : (
                <li key={`c${p.c.id}`} className="border-l-2 border-emerald/60">
                  <CallCard c={p.c} />
                </li>
              ),
            )}
          </ul>
        )}
        {show !== "calls" && trades && trades.length >= 50 && more && (
          <div className="border-t border-border p-3 text-center">
            <button type="button" onClick={older} className="h-8 rounded-lg px-3 text-sm text-text-2 hover:bg-surface-2 hover:text-text">
              Older posts
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

function Leaders({ following }: { following: Set<string> }) {
  const [period, setPeriod] = useState<"7d" | "30d" | "all">("7d");
  const [rows, setRows] = useState<Leader[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    getLeaders(period)
      .then((r) => alive && (setRows(r.leaders), setErr(null)))
      .catch((e) => alive && setErr(e instanceof Error ? e.message : "Could not load"));
    return () => {
      alive = false;
    };
  }, [period]);

  const podium = (rows ?? []).filter((r) => r.realized_usd == null || r.realized_usd > 0).slice(0, 3);
  const rest = (rows ?? []).filter((r) => !podium.includes(r));
  const scale = Math.max(1, ...(rows ?? []).map((r) => Math.abs(r.realized_usd ?? 0)));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-1 self-start rounded-lg border border-border p-0.5" role="group" aria-label="Period">
          {(
            [
              ["7d", "7 days"],
              ["30d", "30 days"],
              ["all", "All time"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" onClick={() => (setRows(null), setPeriod(k))} aria-pressed={period === k} className={segment(period === k)}>
              {label}
            </button>
          ))}
        </div>
        <span className="text-xs text-muted">Ranked by profit taken on the demo account, 3 closed trades or more</span>
      </div>
      {err ? (
        <p className="rounded-xl border border-border bg-surface px-6 py-10 text-center text-sm text-muted">{/not set up/i.test(err) ? "Community opens soon" : err}</p>
      ) : !rows ? (
        <p className="rounded-xl border border-border bg-surface px-6 py-10 text-center text-sm text-muted">Loading</p>
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-border bg-surface px-6 py-10 text-center text-sm text-muted">No ranked traders yet. A trader is ranked after 3 closed demo trades</p>
      ) : (
        <>
          {podium.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-3">
              {podium.map((r) => (
                <article key={r.handle} className="flex flex-col items-center rounded-xl border border-border bg-surface px-4 py-5 text-center">
                  <span className="font-mono text-xs text-muted">#{r.rank}</span>
                  <Link href={`/u/${r.handle}`} className="mt-2 flex flex-col items-center">
                    <TraderAvatar handle={r.handle} src={r.avatar_url} size={56} />
                    <span className="mt-2 max-w-full truncate text-sm text-text hover:underline">{r.display_name || `@${r.handle}`}</span>
                  </Link>
                  <span className="mt-2 font-mono text-xl text-positive">{r.realized_usd != null ? signedMoney(r.realized_usd) : "Hidden"}</span>
                  <span className="mt-0.5 text-xs text-muted">
                    {r.win_rate}% won · {r.trades} trades
                  </span>
                  <div className="mt-3">
                    <FollowButton key={`${r.handle}:${following.has(r.handle)}`} handle={r.handle} initial={following.has(r.handle)} quiet />
                  </div>
                </article>
              ))}
            </div>
          )}
          {rest.length > 0 && (
            <section className="rounded-xl border border-border bg-surface">
              <ul className="divide-y divide-border">
                {rest.map((r) => (
                  <li key={r.handle} className="flex min-h-16 items-center gap-3 px-4 py-2.5">
                    <span className="w-6 shrink-0 text-center font-mono text-xs text-muted">{r.rank}</span>
                    <Link href={`/u/${r.handle}`} className="flex min-w-0 flex-1 items-center gap-3">
                      <TraderAvatar handle={r.handle} src={r.avatar_url} size={36} />
                      <span className="min-w-0">
                        <span className="block truncate text-sm text-text hover:underline">{r.display_name || `@${r.handle}`}</span>
                        <span className="block truncate text-xs text-muted">
                          {r.win_rate}% won · {r.trades} trades · {r.followers} {r.followers === 1 ? "follower" : "followers"}
                        </span>
                      </span>
                    </Link>
                    {/* Profit as a thin bar against the best, like a scoreboard. */}
                    <span className="hidden w-28 sm:block" aria-hidden="true">
                      {r.realized_usd != null && (
                        <span className="block h-1 overflow-hidden rounded-full bg-surface-3">
                          <span className={`block h-full ${r.realized_usd >= 0 ? "bg-positive/70" : "bg-negative/70"}`} style={{ width: `${Math.max(3, (Math.abs(r.realized_usd) / scale) * 100)}%` }} />
                        </span>
                      )}
                    </span>
                    <span className={`w-24 shrink-0 text-right font-mono text-sm ${r.realized_usd == null ? "text-muted" : r.realized_usd >= 0 ? "text-positive" : "text-negative"}`}>
                      {r.realized_usd != null ? signedMoney(r.realized_usd) : "Hidden"}
                    </span>
                    <FollowButton key={`${r.handle}:${following.has(r.handle)}`} handle={r.handle} initial={following.has(r.handle)} quiet />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
