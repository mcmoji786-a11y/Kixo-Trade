"use client";
/* Community, laid out like Discover: the whole width, one header line, the sections as
   tabs. Wide screens get three columns like a social app: you on the left (your card,
   your month, shortcuts), the feed in the middle (For You posts, traders, trades and calls,
   the leaderboard, all of Solana), and who is doing well on the right (top traders, top
   callers, people to follow). Narrower screens put your card above the feed.
   Only demo trades, calls and posts of public profiles appear (social.rs, callouts.rs,
   posts.rs). */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { House, MessageCircle, Activity, ArrowRight, ChevronRight, Clock3, Globe2, Medal, Megaphone, MessagesSquare, PenSquare, Trophy, UserCheck, UserRound, Users, Copy as CopyIcon } from "lucide-react";
import { useAccount, openLogin } from "@/lib/account";
import { useFeatures } from "@/lib/features";
import { getFeed, getLeaders, getMe, getTrader, getTraders, money, PROFILE_EVENT, type Leader, type SocialTrade, type TraderProfile, type TraderRow, type TraderStats } from "@/lib/social";
import { getFeed as getCalls, getLeaders as getCallLeaders, getMine, rankOf, type Callout, type CallerRecord, type Leader as CallLeader } from "@/lib/callouts";
import { FollowButton, TradeLine, TraderAvatar } from "./social-bits";

import { EditProfileDialog } from "./profile-links";
import { TradersTab } from "./people";
import { ChainTrades } from "./chain-trades";
import { CallCard } from "@/components/callouts/call-card";
import { PostsFeed } from "./posts/posts-feed";
import { useUnreadDm } from "@/lib/messages";
import { RankChip } from "./posts/post-card";

type Me = { profile: TraderProfile | null; followers: number; following: number; following_handles: string[] };
type Tab = "foryou" | "following" | "latest" | "calls" | "traders" | "feed" | "chain" | "leaders";
/** Your 30 days and your calls, read once for both of your cards. */
type Mine = { stats: TraderStats; record: CallerRecord | null; all: CallerRecord | null };

const segment = (on: boolean) => `h-8 rounded-md px-3 text-sm transition-colors ${on ? "bg-surface-3 text-text" : "text-text-2 hover:text-text"}`;
const signedMoney = (v: number) => `${v >= 0 ? "+" : "−"}${money(Math.abs(v))}`;

const TABS: { key: Tab; label: string; Icon: typeof Users; posts?: boolean; calls?: boolean }[] = [
  { key: "foryou", label: "For you", Icon: MessagesSquare, posts: true },
  { key: "following", label: "Following", Icon: UserCheck, posts: true },
  { key: "latest", label: "Latest", Icon: Clock3, posts: true },
  { key: "calls", label: "Callouts", Icon: Megaphone, calls: true },
  { key: "traders", label: "Traders", Icon: Users },
  { key: "feed", label: "Trades", Icon: Activity },
  { key: "leaders", label: "Leaderboard", Icon: Trophy },
  { key: "chain", label: "All Solana", Icon: Globe2 },
];

function useMine(handle: string | undefined) {
  const calloutsOn = useFeatures().callouts;
  const [mine, setMine] = useState<{ handle: string; m: Mine } | null>(null);
  useEffect(() => {
    if (!handle) return;
    let alive = true;
    Promise.all([getTrader(handle).catch(() => null), calloutsOn ? getMine().catch(() => null) : Promise.resolve(null)]).then(([t, c]) => {
      if (alive && t) setMine({ handle, m: { stats: t.stats.d30, record: c?.record_30d ?? null, all: c?.record_all ?? null } });
    });
    return () => {
      alive = false;
    };
  }, [handle, calloutsOn]);
  return mine && mine.handle === handle ? mine.m : null;
}

export function CommunityBoard() {
  const auth = useAccount();
  const signedIn = auth.status === "signed-in";
  const [me, setMe] = useState<Me | null>(null);
  const [setupErr, setSetupErr] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<Tab | null>(null);
  const postsOn = useFeatures().posts;
  const calloutsOn = useFeatures().callouts;
  const chatOn = useFeatures().messages;
  const dm = useUnreadDm();
  const mine = useMine(me?.profile?.handle);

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
  const postTab = tab === "foryou" || tab === "following" || tab === "latest";
  const shown: Tab = (postTab && !postsOn) || (tab === "calls" && !calloutsOn) ? "traders" : (tab ?? (postsOn ? "foryou" : me && me.following > 0 ? "feed" : "traders"));
  const following = new Set(me?.following_handles ?? []);
  const pickTab = (k: Tab) => (k === "following" && !signedIn ? openLogin("/community") : (setTab(k), window.scrollTo({ top: 0, behavior: "smooth" })));
  const handle = me?.profile?.handle;
  const navGroups: { title: string; items: NavItem[] }[] = [
    {
      title: "Feed",
      items: [
        ...(postsOn ? [{ label: "Home", Icon: House, tab: "foryou" as Tab, also: ["following", "latest"] as Tab[] }] : []),
        ...(calloutsOn ? [{ label: "Callouts", Icon: Megaphone, tab: "calls" as Tab }] : []),
        { label: "Trades", Icon: Activity, tab: "feed" },
      ],
    },
    {
      title: "Explore",
      items: [
        { label: "Leaderboard", Icon: Trophy, tab: "leaders" },
        { label: "Traders", Icon: Users, tab: "traders" },
        { label: "All Solana", Icon: Globe2, tab: "chain" },
      ],
    },
    {
      title: "You",
      items: [
        ...(chatOn && signedIn ? [{ label: "Messages", Icon: MessageCircle, href: "/messages", badge: dm.chats + dm.requests }] : []),
        ...(handle ? [{ label: "Profile", Icon: UserRound, href: `/u/${handle}` }] : []),
        { label: "Competition", Icon: Medal, href: "/competition" },
        { label: "Copy trading", Icon: CopyIcon, href: "/smart-money" },
      ],
    },
  ];
  const write = () => {
    if (!signedIn) return openLogin("/community");
    setTab("foryou");
    // The composer is on For You; focus it once it is on screen.
    setTimeout(() => document.querySelector<HTMLTextAreaElement>("[data-composer] textarea")?.focus(), 60);
  };

  return (
    <section className="flex w-full flex-col">
      {/* One header line, as on Discover. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border pb-2">
        <h1 className="text-lg font-medium text-text">Community</h1>
        <span className="flex items-center gap-1.5 text-xs text-text-2">
          <span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald/60 motion-reduce:hidden" />
            <span className="relative inline-flex size-2 rounded-full bg-emerald" />
          </span>
          Live
        </span>
        <span className="hidden text-sm text-muted md:inline">Real demo results, coin calls and posts by Kixo traders</span>
        {postsOn && (
          <button type="button" onClick={write} className="ml-auto flex h-8 items-center gap-2 rounded-full bg-text px-4 text-sm font-medium text-bg transition-transform hover:opacity-90 active:scale-95 xl:hidden">
            <PenSquare size={15} strokeWidth={1.75} />
            Post
          </button>
        )}
      </div>

      {me?.profile && editing && <EditProfileDialog profile={me.profile} onClose={() => setEditing(false)} onSaved={() => (setEditing(false), loadMe())} />}

      <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[300px_minmax(0,1fr)_340px]">
        {/* Left: you in one line, then the menu (wide screens) */}
        <aside className="hidden flex-col gap-3 xl:sticky xl:top-16 xl:flex xl:self-start">
          <MeRow signedIn={signedIn} me={me} mine={mine} setupErr={setupErr} />
          <SideNav groups={navGroups} shown={shown} onTab={pickTab} onPost={write} postsOn={postsOn} />
        </aside>

        {/* Middle: the sections */}
        <div className="flex min-w-0 flex-col gap-4">
          <div className="xl:hidden">
            <MeRow signedIn={signedIn} me={me} mine={mine} setupErr={setupErr} />
          </div>
          <SectionHead shown={shown} onTab={pickTab} postsOn={postsOn} />
          <div className="no-scrollbar flex gap-1 overflow-x-auto rounded-xl border border-border bg-surface p-1 xl:hidden" role="tablist" aria-label="Community">
            {TABS.filter((t) => (!t.posts || postsOn) && (!t.calls || calloutsOn)).map(({ key, label, Icon }) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={shown === key}
                onClick={() => (key === "following" && !signedIn ? openLogin("/community") : setTab(key))}
                className={`flex h-10 shrink-0 items-center gap-2 rounded-lg px-4 text-sm transition-all duration-200 focus-visible:outline-2 focus-visible:outline-emerald ${
                  shown === key ? "bg-surface-3 text-text shadow-[inset_0_-2px_0_var(--mx-emerald)]" : "text-text-2 hover:bg-surface-2 hover:text-text"
                }`}
              >
                <Icon size={16} strokeWidth={1.75} className={shown === key ? "text-emerald" : ""} />
                {label}
              </button>
            ))}
          </div>
          <div key={shown} className="fade-up">
            {shown === "foryou" || shown === "following" || shown === "latest" ? (
              <PostsFeed key={shown} tab={shown} />
            ) : shown === "calls" ? (
              <CallsTab signedIn={signedIn} />
            ) : shown === "traders" ? <TradersTab onFollow={loadMe} /> : shown === "feed" ? <Feed signedIn={signedIn} hasFollows={(me?.following ?? 0) > 0} /> : shown === "chain" ? <ChainTrades /> : <Leaders following={following} />}
          </div>
        </div>

        {/* Right: who is doing well */}
        <aside className="flex flex-col gap-4 lg:sticky lg:top-16 lg:self-start">
          <TopThisWeek following={following} onAll={() => (setTab("leaders"), window.scrollTo({ top: 0, behavior: "smooth" }))} />
          <TopCallers />
          <WhoToFollow following={following} onFollow={loadMe} />
        </aside>
      </div>
    </section>
  );
}

/** You, in one line: picture, name and handle. A click opens your profile. */
function MeRow({ signedIn, me, mine, setupErr }: { signedIn: boolean; me: Me | null; mine: Mine | null; setupErr: string | null }) {
  if (!signedIn)
    return (
      <button type="button" onClick={() => openLogin("/community")} className="flex w-full items-center gap-3 rounded-2xl border border-border bg-surface p-3 text-left transition-colors hover:bg-surface-2">
        <span className="flex size-11 items-center justify-center rounded-full bg-surface-3 text-text-2">
          <UserRound size={20} strokeWidth={1.75} />
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-medium text-text">Sign in</span>
          <span className="block text-xs text-text-2">Your profile, posts and chats</span>
        </span>
      </button>
    );
  if (setupErr) return <p className="rounded-2xl border border-border bg-surface p-3 text-sm text-text-2">{/not set up/i.test(setupErr) ? "Community opens soon" : setupErr}</p>;
  if (!me?.profile) return <div className="h-[70px] animate-pulse rounded-2xl border border-border bg-surface" />;
  const p = me.profile;
  const st = mine?.stats;
  const tone = st && st.trades > 0 && st.realized_usd != null ? (st.realized_usd >= 0 ? "up" : "down") : null;
  return (
    <Link href={`/u/${p.handle}`} className="group flex items-center gap-3 rounded-2xl border border-border bg-surface p-3 transition-colors hover:bg-surface-2" title="Open your profile">
      <TraderAvatar handle={p.handle} src={p.avatar_url} size={44} tone={tone} />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-sm font-semibold text-text">{p.display_name || `@${p.handle}`}</span>
          <RankChip rank={rankOf(mine?.all)} />
        </span>
        <span className="block truncate font-mono text-xs text-muted">@{p.handle}</span>
      </span>
      <ChevronRight size={16} strokeWidth={1.75} className="shrink-0 text-muted transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-text" />
    </Link>
  );
}

type NavItem = { label: string; Icon: typeof Users; tab?: Tab; also?: Tab[]; href?: string; badge?: number };

/** The left column, like a social app's menu, in three short groups, and a large Post
 *  button. The middle column's own tabs are not repeated here. */
function SideNav({ groups, shown, onTab, onPost, postsOn }: { groups: { title: string; items: NavItem[] }[]; shown: Tab; onTab: (t: Tab) => void; onPost: () => void; postsOn: boolean }) {
  const row = (on: boolean) =>
    `group relative flex h-10 w-full items-center gap-3 rounded-lg px-3 text-sm transition-colors ${on ? "bg-surface-3 font-medium text-text" : "text-text-2 hover:bg-surface-2 hover:text-text"}`;
  return (
    <nav className="flex flex-col rounded-2xl border border-border bg-surface p-2" aria-label="Community menu">
      {groups
        .filter((g) => g.items.length > 0)
        .map((g, gi) => (
          <div key={g.title} className={gi > 0 ? "mt-2 border-t border-border pt-2" : ""}>
            <p className="px-3 pt-1 pb-1.5 text-[11px] text-muted">{g.title}</p>
            {g.items.map(({ label, Icon, tab, also, href, badge }) => {
              const on = !!tab && (shown === tab || !!also?.includes(shown));
              const inner = (
                <>
                  {on && <span className="absolute top-2 bottom-2 left-0 w-0.5 rounded-full bg-emerald" aria-hidden="true" />}
                  <Icon size={18} strokeWidth={1.75} className={`shrink-0 transition-colors ${on ? "text-emerald" : "text-text-2 group-hover:text-text"}`} />
                  <span className="truncate">{label}</span>
                  {!!badge && <span className="ml-auto min-w-5 rounded-full bg-emerald px-1.5 text-center font-mono text-[11px] leading-5 text-bg">{badge > 99 ? "99+" : badge}</span>}
                  {href && !badge && <ChevronRight size={14} strokeWidth={1.75} className="ml-auto text-muted opacity-0 transition-opacity group-hover:opacity-100" />}
                </>
              );
              return href ? (
                <Link key={label} href={href} className={row(false)}>
                  {inner}
                </Link>
              ) : (
                <button key={label} type="button" onClick={() => tab && onTab(tab)} aria-current={on ? "page" : undefined} className={row(on)}>
                  {inner}
                </button>
              );
            })}
          </div>
        ))}
      {postsOn && (
        <button type="button" onClick={onPost} className="mt-3 flex h-10 items-center justify-center gap-2 rounded-full bg-text text-sm font-medium text-bg transition-transform hover:opacity-90 active:scale-[0.98]">
          <PenSquare size={16} strokeWidth={1.75} />
          New post
        </button>
      )}
    </nav>
  );
}

const SECTION: Partial<Record<Tab, { title: string; sub: string; Icon: typeof Users }>> = {
  calls: { title: "Callouts", sub: "Coins traders called, scored by Kixo from the live market for 7 days", Icon: Megaphone },
  feed: { title: "Trades", sub: "Demo trades and calls by Kixo traders, live", Icon: Activity },
  leaders: { title: "Leaderboard", sub: "Ranked by profit taken on the demo account", Icon: Trophy },
  traders: { title: "Traders", sub: "Every public Kixo trader, with their last 30 days", Icon: Users },
  chain: { title: "All Solana", sub: "Live trades across Solana memecoins", Icon: Globe2 },
};

/** Wide screens (with the menu): the feed's For you, Following and Latest, or the open
 *  section's name. */
function SectionHead({ shown, onTab, postsOn }: { shown: Tab; onTab: (t: Tab) => void; postsOn: boolean }) {
  const feed = postsOn && (shown === "foryou" || shown === "following" || shown === "latest");
  if (feed)
    return (
      <div className="hidden overflow-hidden rounded-xl border border-border bg-surface xl:flex" role="tablist" aria-label="Feed">
        {(
          [
            ["foryou", "For you"],
            ["following", "Following"],
            ["latest", "Latest"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={shown === k}
            onClick={() => onTab(k)}
            className={`relative h-12 flex-1 text-[15px] transition-colors hover:bg-surface-2/60 ${shown === k ? "font-semibold text-text" : "text-text-2 hover:text-text"}`}
          >
            {label}
            {shown === k && <span className="grow-x absolute bottom-0 left-1/2 h-[3px] w-14 -translate-x-1/2 rounded-full bg-emerald" aria-hidden="true" />}
          </button>
        ))}
      </div>
    );
  const s = SECTION[shown];
  if (!s) return null;
  return (
    <div className="hidden items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 xl:flex">
      <span className="flex size-9 items-center justify-center rounded-lg bg-surface-3 text-emerald">
        <s.Icon size={18} strokeWidth={1.75} />
      </span>
      <div className="min-w-0">
        <h2 className="text-base font-semibold text-text">{s.title}</h2>
        <p className="truncate text-xs text-text-2">{s.sub}</p>
      </div>
    </div>
  );
}

/** People worth following: the best of the last 30 days you do not follow yet. */
function WhoToFollow({ following, onFollow }: { following: Set<string>; onFollow: () => void }) {
  const [rows, setRows] = useState<TraderRow[] | null>(null);
  useEffect(() => {
    let alive = true;
    getTraders("", "followers")
      .then((r) => alive && setRows(r.traders))
      .catch(() => alive && setRows([]));
    return () => {
      alive = false;
    };
  }, []);
  const pick = (rows ?? [])
    .filter((r) => !r.me && !r.i_follow && !following.has(r.handle))
    .sort((a, b) => (b.month?.up ? 1 : 0) - (a.month?.up ? 1 : 0) || (b.month?.pnl_usd ?? 0) - (a.month?.pnl_usd ?? 0) || b.followers - a.followers)
    .slice(0, 4);
  if (pick.length === 0) return null;
  return (
    <section className="rounded-2xl border border-border bg-surface">
      <h2 className="border-b border-border px-4 py-3 text-sm font-medium text-text">Who to follow</h2>
      <ul className="divide-y divide-border">
        {pick.map((r) => (
          <li key={r.handle} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-2/50">
            <Link href={`/u/${r.handle}`} className="flex min-w-0 flex-1 items-center gap-3">
              <TraderAvatar handle={r.handle} src={r.avatar_url} size={40} tone={r.month ? (r.month.up ? "up" : "down") : null} />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-text hover:underline">{r.display_name || `@${r.handle}`}</span>
                <span className="block truncate text-xs text-muted">{r.month ? `${r.month.win_rate}% won · ${r.month.trades} trades` : `@${r.handle}`}</span>
              </span>
            </Link>
            <FollowButton key={`${r.handle}:${r.i_follow}`} handle={r.handle} initial={false} quiet onChange={onFollow} />
          </li>
        ))}
      </ul>
    </section>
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
    <section className="rounded-2xl border border-border bg-surface">
      <div className="flex items-baseline justify-between border-b border-border px-4 py-3">
        <h2 className="text-sm font-medium text-text">Top traders this week</h2>
        <button type="button" onClick={onAll} className="flex items-center gap-1 text-xs text-text-2 hover:text-text">
          See all
          <ArrowRight size={12} strokeWidth={1.75} />
        </button>
      </div>
      <ol className="divide-y divide-border">
        {rows.map((r, i) => (
          <li key={r.handle} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-surface-2/50">
            <span className="w-4 font-mono text-xs text-muted">{i + 1}</span>
            <Link href={`/u/${r.handle}`} className="flex min-w-0 flex-1 items-center gap-2.5">
              <TraderAvatar handle={r.handle} src={r.avatar_url} size={36} />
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
    <section className="rounded-2xl border border-border bg-surface">
      <div className="flex items-baseline justify-between border-b border-border px-4 py-3">
        <h2 className="text-sm font-medium text-text">Top callers this week</h2>
        <Link href="/callouts" className="text-xs text-text-2 hover:text-text">
          Callouts
        </Link>
      </div>
      <ol className="divide-y divide-border">
        {rows.map((r, i) => (
          <li key={r.handle} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-surface-2/50">
            <span className="w-4 font-mono text-xs text-muted">{i + 1}</span>
            <Link href={`/u/${r.handle}`} className="flex min-w-0 flex-1 items-center gap-2.5">
              <TraderAvatar handle={r.handle} src={r.avatar_url} size={36} />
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

/** Callouts inside Community: the latest calls (everyone or the people you follow), each
 *  with its track and what happened after, and the way to the full Callouts page. */
function CallsTab({ signedIn }: { signedIn: boolean }) {
  const [scope, setScope] = useState<"everyone" | "following">("everyone");
  const [items, setItems] = useState<Callout[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      getCalls(scope)
        .then((r) => alive && (setItems(r.items), setErr(null)))
        .catch((e) => alive && setErr(e instanceof Error ? e.message : "Could not load"));
    void load();
    const id = setInterval(load, 20_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [scope]);
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <div className="flex gap-1 rounded-lg border border-border p-0.5" role="group" aria-label="Whose calls">
          {(
            [
              ["everyone", "Everyone"],
              ["following", "Following"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" onClick={() => (k === "following" && !signedIn ? openLogin("/community") : (setItems(null), setScope(k)))} aria-pressed={scope === k} className={segment(scope === k)}>
              {label}
            </button>
          ))}
        </div>
        <span className="text-xs text-muted">Every call is scored by Kixo from the live market for 7 days</span>
        <Link href="/callouts" className="ml-auto flex items-center gap-1 text-sm text-emerald hover:underline">
          Open Callouts
          <ArrowRight size={14} strokeWidth={1.75} />
        </Link>
      </div>
      {err ? (
        <p className="px-6 py-10 text-center text-sm text-muted">{err}</p>
      ) : !items ? (
        <p className="px-6 py-10 text-center text-sm text-muted">Loading</p>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
          <Megaphone size={20} strokeWidth={1.5} className="text-muted" />
          <p className="text-sm text-text-2">{scope === "following" ? "No calls yet from the traders you follow" : "No calls yet. Post a coin address and turn on Make it a call"}</p>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((c, i) => (
            <li key={c.id} className="fade-up" style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}>
              <CallCard c={c} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
