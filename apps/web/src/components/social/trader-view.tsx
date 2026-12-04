"use client";
/* A Kixo trader's page, laid out like a social profile: a full banner, a large picture
   ringed green or red by their last 30 days, who they are and their key numbers; then how
   they did, their coin calls with the Caller Score, their positions and trade history; and
   the two actions: follow (their trades in your feed) and copy (on your demo account).
   ?tab=calls opens on their calls. */
import { useEffect, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRight, CalendarDays, Clock3, Copy as CopyIcon, LineChart, Megaphone, MessageCircle, MessagesSquare, PenLine, Wallet } from "lucide-react";
import { getTrader, viewProfile, money, type Trader, type TraderStats } from "@/lib/social";
import { BadgeChip, PnlCalendar, PnlChart, ShareProfile } from "./profile-parts";
import { ProfileHistory, ProfilePositions } from "./profile-portfolio";
import { addCopy, removeCopy, useCopies } from "@/lib/copy";
import { useAccount, openLogin } from "@/lib/account";
import { pushToast } from "@/lib/toast";
import { FollowButton, TradeLine, TraderAvatar } from "./social-bits";
import { GenBanner } from "./gen-art";
import { FollowCounts } from "./people";
import { EditProfileDialog, ProfileLinks } from "./profile-links";
import { useFeatures } from "@/lib/features";
import { getCaller, rankOf, type CallerPage } from "@/lib/callouts";
import { RankChip } from "./posts/post-card";
import { CallCard, CallTable } from "@/components/callouts/call-card";
import { RecordCard } from "@/components/callouts/callouts-board";
import { UserPosts } from "./posts/posts-feed";
import { MessageButton } from "@/components/messages/message-button";
import { HourBars, InsightsCard, LastDayCard, useHourly } from "./profile-insights";
import { StoryViewer, useStories } from "./posts/stories";

type ProfileTab = "posts" | "replies" | "overview" | "calls" | "positions" | "history";

const AMOUNTS = [10, 25, 50, 100];

export function TraderView() {
  const params = useParams<{ handle: string }>();
  const router = useRouter();
  const handle = (params?.handle ?? "").toLowerCase().replace(/^%40|^@/, "");
  const [t, setT] = useState<Trader | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [editing, setEditing] = useState(false);
  const [period, setPeriod] = useState<"h24" | "d7" | "d30" | "all">("d30");
  const viewer = useAccount();
  const counted = useRef(false);
  const search = useSearchParams();
  const calloutsOn = useFeatures().callouts;
  const asked = search.get("tab");
  const postsOn = useFeatures().posts;
  const [picked, setTab] = useState<ProfileTab | null>(asked === "calls" || asked === "positions" || asked === "history" || asked === "posts" || asked === "replies" || asked === "overview" ? asked : null);
  // Like a social profile, it opens on the trader's posts.
  const want = picked ?? (postsOn ? "posts" : "overview");
  const tab: ProfileTab = (want === "posts" || want === "replies") && !postsOn ? "overview" : want;
  const calls = useCalls(handle, calloutsOn);
  const stories = useStories(postsOn ? handle : "\u0000");
  const [storyOpen, setStoryOpen] = useState(false);
  const live = postsOn ? (stories.people ?? []).filter((p) => p.author.handle === handle) : [];

  useEffect(() => {
    let stop = false;
    const load = () =>
      getTrader(handle)
        .then((v) => !stop && (setT(v), setErr(null), setNow(Date.now())))
        .catch((e) => !stop && setErr(e instanceof Error ? e.message : "Could not load"));
    void load();
    const id = setInterval(load, 10_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [handle]);

  useEffect(() => {
    if (!t || t.own || counted.current || viewer.status !== "signed-in") return;
    counted.current = true;
    void viewProfile(handle).catch(() => {});
  }, [t, handle, viewer.status]);

  if (err) return <p className="py-20 text-center text-sm text-text-2">{/not set up/i.test(err) ? "Community opens soon" : err}</p>;
  if (!t) return <p className="py-20 text-center text-sm text-muted">Loading</p>;
  const p = t.profile;
  const s = period === "h24" ? null : t.stats[period];
  const m30 = t.stats.d30;
  const tone = m30 && m30.trades > 0 && m30.realized_usd != null ? (m30.realized_usd >= 0 ? "up" : "down") : null;

  const rank = rankOf(calls?.record_all);
  const rec30 = calls?.record_30d;
  const TABS: [ProfileTab, string, typeof Clock3][] = [
    ...(postsOn ? ([["posts", "Posts", MessagesSquare], ["replies", "Replies", MessageCircle]] as [ProfileTab, string, typeof Clock3][]) : []),
    ...(calloutsOn ? ([["calls", calls?.record_all.calls ? `Calls ${calls.record_all.calls}` : "Calls", Megaphone]] as [ProfileTab, string, typeof Clock3][]) : []),
    ["overview", "Results", LineChart],
    ["positions", "Positions", Wallet],
    ["history", "History", Clock3],
  ];

  return (
    <section className="mx-auto flex w-full max-w-[1400px] flex-col gap-4">
      <Link href="/community" className="flex items-center gap-1.5 self-start text-sm text-text-2 transition-colors hover:text-text">
        <ArrowLeft size={15} strokeWidth={1.75} />
        Community
      </Link>

      {/* The header: banner, picture (stories ring when live), who they are, actions. */}
      <div className="overflow-hidden rounded-2xl border border-border bg-surface">
        <div className="relative h-32 w-full bg-surface-2 sm:h-44">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {p.banner_url ? <img src={p.banner_url} alt="" className="h-full w-full object-cover" /> : <GenBanner seed={p.handle} />}
          <span className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-surface to-transparent" aria-hidden="true" />
        </div>
        <div className="px-5 pb-0 sm:px-6">
          <div className="-mt-12 flex flex-wrap items-end justify-between gap-3 sm:-mt-16">
            <button
              type="button"
              onClick={() => live.length > 0 && setStoryOpen(true)}
              disabled={live.length === 0}
              aria-label={live.length > 0 ? "Open stories" : undefined}
              title={live.length > 0 ? "Stories" : undefined}
              className={`rounded-full ring-4 ring-surface transition-transform duration-200 ${live.length > 0 ? `hover:scale-[1.03] ${live[0].all_seen ? "outline-2 outline-offset-2 outline-border" : "outline-2 outline-offset-2 outline-emerald"}` : ""}`}
            >
              <span className="sm:hidden">
                <TraderAvatar handle={p.handle} src={p.avatar_url} size={96} tone={tone} />
              </span>
              <span className="hidden sm:block">
                <TraderAvatar handle={p.handle} src={p.avatar_url} size={124} tone={tone} />
              </span>
            </button>
            {storyOpen && live.length > 0 && <StoryViewer people={live} start={0} onClose={() => (setStoryOpen(false), stories.reload())} />}
            <div className="flex flex-wrap gap-2 pb-1">
              <ShareProfile handle={p.handle} />
              {t.own ? (
                <button type="button" onClick={() => setEditing(true)} className="flex h-9 items-center gap-1.5 rounded-full border border-border px-4 text-sm text-text transition-colors hover:bg-surface-2">
                  <PenLine size={15} strokeWidth={1.75} />
                  Edit profile
                </button>
              ) : (
                <>
                  <MessageButton handle={p.handle} />
                  <CopyTrader handle={p.handle} />
                  <FollowButton handle={p.handle} initial={t.i_follow} onChange={(on) => setT({ ...t, i_follow: on, followers: t.followers + (on ? 1 : -1) })} />
                </>
              )}
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <h1 className="truncate text-2xl font-semibold text-text">{p.display_name || `@${p.handle}`}</h1>
            <RankChip rank={rank} />
            {(t.badges ?? []).map((b) => (
              <BadgeChip key={b.key} b={b} />
            ))}
          </div>
          <p className="font-mono text-sm text-muted">
            @{p.handle}
            {!p.public && " · private"}
          </p>
          {p.bio && <p className="mt-3 max-w-2xl text-[15px] leading-6 whitespace-pre-line text-text">{p.bio}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-text-2">
            {p.created_at && (
              <span className="flex items-center gap-1.5 text-muted">
                <CalendarDays size={14} strokeWidth={1.5} />
                Joined {new Date(p.created_at).toLocaleDateString("en-US", { month: "long", year: "numeric" })}
              </span>
            )}
          </div>
          <div className="mt-3">
            <ProfileLinks p={p} />
          </div>
          {/* The numbers people look for first, as on social apps. */}
          <div className="mt-5 flex flex-wrap items-center gap-x-8 gap-y-3 border-t border-border py-4">
            <FollowCounts key={t.followers} handle={p.handle} followers={t.followers} following={t.following} big />
            <span className="hidden h-8 w-px bg-border sm:block" aria-hidden="true" />
            <HeadStat n={m30 ? String(m30.trades) : "0"} label="Trades, 30 days" />
            <HeadStat n={m30 && m30.trades ? `${m30.win_rate}%` : "—"} label="Won" />
            <HeadStat n={m30 && m30.trades ? (m30.realized_usd == null ? "Hidden" : signed(m30.realized_usd)) : "—"} label="Profit, 30 days" tone={!m30?.trades || m30.realized_usd == null ? "" : m30.realized_usd >= 0 ? "text-positive" : "text-negative"} />
          </div>
        </div>
      </div>

      {t.own && editing && (
        <EditProfileDialog
          profile={p}
          onClose={() => setEditing(false)}
          onSaved={(np) => (setEditing(false), np.handle !== p.handle ? router.replace(`/u/${np.handle}`) : setT({ ...t, profile: np }))}
        />
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-4">
          <nav className="no-scrollbar flex gap-1 overflow-x-auto rounded-xl border border-border bg-surface p-1" aria-label="Profile">
            {TABS.map(([k, label, Icon]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                aria-current={tab === k ? "page" : undefined}
                className={`flex h-10 shrink-0 items-center gap-2 rounded-lg px-4 text-sm transition-all duration-200 ${tab === k ? "bg-surface-3 text-text shadow-[inset_0_-2px_0_var(--mx-emerald)]" : "text-text-2 hover:bg-surface-2 hover:text-text"}`}
              >
                <Icon size={16} strokeWidth={1.75} className={tab === k ? "text-emerald" : ""} />
                {label}
              </button>
            ))}
          </nav>

          <div key={tab} className="fade-up flex flex-col gap-4">
            {tab === "posts" && <UserPosts handle={p.handle} only="posts" />}
            {tab === "replies" && <UserPosts handle={p.handle} only="replies" />}
            {tab === "calls" && <ProfileCalls page={calls} own={t.own} />}
            {tab === "positions" && <ProfilePositions handle={p.handle} />}
            {tab === "history" && <ProfileHistory handle={p.handle} />}
            {tab === "overview" && (
              <>
                <section className="rounded-xl border border-border bg-surface">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
                    <h2 className="text-sm font-medium text-text">Results</h2>
                    <div className="flex gap-1 rounded-lg border border-border p-0.5" role="group" aria-label="Period">
                      {(
                        [
                          ["h24", "24 hours"],
                          ["d7", "7 days"],
                          ["d30", "30 days"],
                          ["all", "All"],
                        ] as const
                      ).map(([k, label]) => (
                        <button key={k} type="button" onClick={() => setPeriod(k)} aria-pressed={period === k} className={`h-7 rounded-md px-2.5 text-xs ${period === k ? "bg-surface-3 text-text" : "text-text-2 hover:text-text"}`}>
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {period === "h24" ? (
                    <DayHours handle={p.handle} />
                  ) : (
                    <>
                      <Stats s={s} />
                      {t.hidden_amounts ? <p className="px-5 py-4 text-xs text-muted">This trader shows results as percentages only</p> : <PnlChart daily={t.daily ?? []} days={period === "d7" ? 7 : period === "d30" ? 30 : 120} />}
                    </>
                  )}
                </section>
                <PnlCalendar daily={t.daily ?? []} hidden={!!t.hidden_amounts} />
                <section className="rounded-xl border border-border bg-surface">
                  <div className="border-b border-border px-5 py-3">
                    <h2 className="text-sm font-medium text-text">Latest trades</h2>
                    <p className="mt-0.5 text-xs text-muted">Demo account, live market prices and real fees</p>
                  </div>
                  {t.trades.length === 0 ? (
                    <p className="px-6 py-10 text-center text-sm text-muted">No trades yet</p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {t.trades.slice(0, 10).map((x) => (
                        <TradeLine key={x.id} t={{ ...x, handle: x.handle ?? p.handle }} now={now} showTrader={false} all={t.trades} />
                      ))}
                    </ul>
                  )}
                  {t.trades.length > 10 && (
                    <button type="button" onClick={() => setTab("history")} className="w-full border-t border-border py-2.5 text-xs text-text-2 hover:text-text">
                      See all trades
                    </button>
                  )}
                </section>
              </>
            )}
          </div>
        </div>

        {/* The side: their numbers, their calls, and about them. */}
        <aside className="flex flex-col gap-4 lg:sticky lg:top-16 lg:self-start">
          {t.own && <InsightsCard />}
          <LastDayCard handle={p.handle} onMore={() => (setTab("overview"), setPeriod("h24"))} />
          <section className="overflow-hidden rounded-2xl border border-border bg-surface">
            <h2 className="border-b border-border px-4 py-3 text-sm font-medium text-text">Last 30 days</h2>
            <dl className="grid grid-cols-2 gap-px bg-border font-mono tabular-nums">
              <Key k="Profit" v={m30 && m30.trades ? (m30.realized_usd == null ? "Hidden" : signed(m30.realized_usd)) : "—"} tone={!m30?.trades || m30.realized_usd == null ? "" : m30.realized_usd >= 0 ? "text-positive" : "text-negative"} />
              <Key k="Won" v={m30 && m30.trades ? `${m30.win_rate}%` : "—"} />
              <Key k="Closed trades" v={m30 ? String(m30.trades) : "—"} />
              <Key k="Best trade" v={m30?.best_usd == null ? "—" : m30.best_usd ? signed(m30.best_usd) : "—"} tone={m30?.best_usd && m30.best_usd > 0 ? "text-positive" : ""} />
            </dl>
            <button type="button" onClick={() => setTab("overview")} className="flex w-full items-center justify-center gap-1 border-t border-border py-2.5 text-xs text-text-2 transition-colors hover:text-text">
              All results
              <ArrowRight size={12} strokeWidth={1.75} />
            </button>
          </section>

          {calloutsOn && (
            <section className="overflow-hidden rounded-2xl border border-border bg-surface">
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <h2 className="text-sm font-medium text-text">Calls</h2>
                <RankChip rank={rank} />
              </div>
              {rec30 && calls && calls.record_all.calls > 0 ? (
                <div className="px-4 py-4">
                  <p className="font-mono text-3xl text-text tabular-nums">
                    {rec30.calls ? rec30.score : calls.record_all.score}
                    <span className="ml-2 font-sans text-xs text-muted">Caller Score{rec30.calls ? ", 30 days" : ", all time"}</span>
                  </p>
                  {/* How far the score is along 0 to 100. */}
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-3">
                    <div className="grow-x h-full rounded-full bg-emerald" style={{ width: `${Math.max(2, rec30.calls ? rec30.score : calls.record_all.score)}%` }} />
                  </div>
                  <dl className="mt-4 grid grid-cols-3 gap-2 font-mono text-sm tabular-nums">
                    <Mini k="Calls" v={String(calls.record_all.calls)} />
                    <Mini k="2x first" v={calls.record_all.hit_rate != null ? `${Math.round(calls.record_all.hit_rate * 100)}%` : "—"} />
                    <Mini k="Best" v={calls.record_all.best_x != null ? `${calls.record_all.best_x.toFixed(1)}x` : "—"} />
                  </dl>
                </div>
              ) : (
                <p className="px-4 py-5 text-sm text-text-2">{t.own ? "You have not called a coin yet. Post a coin address and turn on Make it a call" : "No calls yet"}</p>
              )}
              <button type="button" onClick={() => setTab("calls")} className="flex w-full items-center justify-center gap-1 border-t border-border py-2.5 text-xs text-text-2 transition-colors hover:text-text">
                Every call
                <ArrowRight size={12} strokeWidth={1.75} />
              </button>
            </section>
          )}
        </aside>
      </div>
    </section>
  );
}

function HeadStat({ n, label, tone = "" }: { n: string; label: string; tone?: string }) {
  return (
    <div className="flex flex-col">
      <span className={`font-mono text-lg font-medium tabular-nums ${tone || "text-text"}`}>{n}</span>
      <span className="text-xs text-text-2">{label}</span>
    </div>
  );
}

/** Results hour by hour for the last 24 hours, in the Results tab. */
function DayHours({ handle }: { handle: string }) {
  const h = useHourly(handle, 24);
  if (!h) return <div className="m-5 h-48 animate-pulse rounded-lg bg-surface-2/60" />;
  const best = h.hours.reduce<null | (typeof h.hours)[number]>((b, r) => (r.realized_usd != null && r.realized_usd > (b?.realized_usd ?? 0) ? r : b), null);
  return (
    <div className="px-5 py-4">
      <dl className="mb-4 grid grid-cols-2 gap-4 font-mono tabular-nums sm:grid-cols-4">
        <Mini k="Profit" v={h.trades === 0 ? "—" : h.realized_usd == null ? "Hidden" : signed(h.realized_usd)} />
        <Mini k="Closed trades" v={String(h.trades)} />
        <Mini k="Won" v={h.trades ? `${Math.round((h.wins / h.trades) * 100)}%` : "—"} />
        <Mini k="Best hour" v={best ? new Date(best.hour * 1000).toLocaleTimeString("en-US", { hour: "numeric" }) : "—"} />
      </dl>
      <HourBars h={h} tall />
      <p className="mt-3 text-xs text-muted">Each bar is one hour of profit taken (sells), in your time zone. Hover a bar for its figure</p>
    </div>
  );
}

function Mini({ k, v }: { k: string; v: string }) {
  return (
    <div className="min-w-0">
      <dt className="font-sans text-[11px] text-muted">{k}</dt>
      <dd className="truncate text-text">{v}</dd>
    </div>
  );
}

const signed = (v: number) => `${v >= 0 ? "+" : "−"}${money(Math.abs(v))}`;

function Key({ k, v, tone = "", sub }: { k: string; v: string; tone?: string; sub?: string }) {
  return (
    <div className="bg-surface px-4 py-3">
      <dt className="font-sans text-xs text-muted">{k}</dt>
      <dd className={`mt-1 text-xl ${tone || "text-text"}`}>{v}</dd>
      {sub && <dd className="mt-0.5 font-sans text-[11px] text-muted">{sub}</dd>}
    </div>
  );
}

/** A trader's calls and Caller Score, refreshed every 30 seconds. */
function useCalls(handle: string, on: boolean) {
  const [page, setPage] = useState<{ handle: string; page: CallerPage } | null>(null);
  useEffect(() => {
    if (!on || !handle) return;
    let alive = true;
    const load = () =>
      getCaller(handle)
        .then((r) => alive && setPage({ handle, page: r }))
        .catch(() => {});
    void load();
    const id = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [handle, on]);
  return page?.handle === handle ? page.page : null;
}

/** Everyone can see a trader's calls: their record and every call with what happened. */
function ProfileCalls({ page, own }: { page: CallerPage | null; own: boolean }) {
  if (!page) return <p className="rounded-xl border border-border bg-surface px-6 py-10 text-center text-sm text-muted">Loading</p>;
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="grid gap-px border-b border-border bg-border sm:grid-cols-2">
        <RecordCard title="Last 30 days" r={page.record_30d} />
        <RecordCard title="All time" r={page.record_all} />
      </div>
      {page.items.length === 0 ? (
        <div className="px-6 py-12 text-center">
          <p className="text-sm text-text-2">{own ? "You have not called a coin yet" : "No calls yet"}</p>
          {own && (
            <Link href="/callouts" className="mt-3 inline-block text-sm text-emerald hover:underline">
              Call a coin
            </Link>
          )}
        </div>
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
    </section>
  );
}

function Stats({ s }: { s: TraderStats }) {
  if (!s) return <p className="px-5 py-6 text-sm text-muted">No results yet</p>;
  return (
    <dl className="grid grid-cols-2 gap-px border-b border-border bg-border sm:grid-cols-5">
      {(
        [
          ["Profit", s.realized_usd == null ? "Hidden" : `${s.realized_usd >= 0 ? "+" : ""}${money(s.realized_usd)}`, s.realized_usd == null ? "text-muted" : s.realized_usd >= 0 ? "text-positive" : "text-negative"],
          ["Win rate", s.trades ? `${s.win_rate}%` : "—", "text-text"],
          ["Closed trades", String(s.trades), "text-text"],
          ["Best trade", s.best_usd == null ? "Hidden" : s.best_usd ? `${s.best_usd > 0 ? "+" : ""}${money(s.best_usd)}` : "—", s.best_usd == null ? "text-muted" : s.best_usd > 0 ? "text-positive" : s.best_usd < 0 ? "text-negative" : "text-text"],
          ["Volume", s.volume_usd == null ? "Hidden" : money(s.volume_usd), s.volume_usd == null ? "text-muted" : "text-text"],
        ] as const
      ).map(([k, v, tone]) => (
        <div key={k} className="bg-surface px-5 py-4">
          <dt className="text-xs text-muted">{k}</dt>
          <dd className={`mt-1 font-mono text-lg ${tone}`}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One tap to copy: an amount per trade, then every new trade of this trader is copied on
 *  the demo account (lib/copy.ts, components/smart/copy-engine.tsx). */
export function CopyTrader({ handle, compact = false }: { handle: string; compact?: boolean }) {
  const auth = useAccount();
  const copies = useCopies();
  const mine = copies.find((c) => c.leader === `@${handle}`);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(25);

  if (mine) {
    return (
      <button type="button" onClick={() => removeCopy(mine.id)} className={`flex items-center gap-2 rounded-lg border border-emerald/40 bg-emerald/10 text-emerald ${compact ? "h-7 px-2.5 text-xs" : "h-9 px-4 text-sm"}`} title="Stop copying">
        <CopyIcon size={14} strokeWidth={1.5} />
        Copying
      </button>
    );
  }
  const start = () => {
    const err = addCopy(`@${handle}`, "demo", { amount, minSafety: null, mirrorSells: true });
    if (err) return pushToast({ tone: "bad", title: err });
    setOpen(false);
    pushToast({ tone: "good", title: `Copying @${handle} on demo`, body: `$${amount} on each of their new buys, sold when they sell` });
  };
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => (auth.status === "signed-in" ? setOpen(!open) : openLogin(`/u/${handle}`))}
        className={`flex items-center gap-2 rounded-lg border border-border text-text hover:bg-surface-2 ${compact ? "h-7 px-2.5 text-xs" : "h-9 px-4 text-sm"}`}
      >
        <CopyIcon size={14} strokeWidth={1.5} />
        Copy
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-2 w-72 rounded-xl border border-border bg-surface p-4 shadow-2xl shadow-black/50">
          <p className="text-sm text-text">Copy @{handle}</p>
          <p className="mt-1 text-xs text-text-2">Each of their new buys is bought on your demo account, and sold the same share when they sell</p>
          <div className="mt-3 grid grid-cols-4 gap-1.5">
            {AMOUNTS.map((a) => (
              <button key={a} type="button" onClick={() => setAmount(a)} aria-pressed={amount === a} className={`h-9 rounded-lg border font-mono text-sm ${amount === a ? "border-emerald/50 bg-emerald/10 text-emerald" : "border-border text-text-2 hover:bg-surface-2"}`}>
                ${a}
              </button>
            ))}
          </div>
          <button type="button" onClick={start} className="mt-3 h-10 w-full rounded-lg bg-emerald text-sm font-medium text-bg hover:opacity-90">
            Start copying
          </button>
          <p className="mt-2 text-[11px] text-muted">Runs while Kixo is open. Manage it under Wallet Monitor or Smart Money</p>
        </div>
      )}
    </div>
  );
}
