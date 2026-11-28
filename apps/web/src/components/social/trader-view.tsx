"use client";
/* A Kixo trader's page, laid out like a social profile: a full banner, a large picture
   ringed green or red by their last 30 days, who they are and their key numbers; then how
   they did, their coin calls with the Caller Score, their positions and trade history; and
   the two actions: follow (their trades in your feed) and copy (on your demo account).
   ?tab=calls opens on their calls. */
import { useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { CalendarDays, Copy as CopyIcon } from "lucide-react";
import { getTrader, money, type Trader, type TraderStats } from "@/lib/social";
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
import { StoryViewer, useStories } from "./posts/stories";

type ProfileTab = "posts" | "overview" | "calls" | "positions" | "history";

const AMOUNTS = [10, 25, 50, 100];

export function TraderView() {
  const params = useParams<{ handle: string }>();
  const router = useRouter();
  const handle = (params?.handle ?? "").toLowerCase().replace(/^%40|^@/, "");
  const [t, setT] = useState<Trader | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [editing, setEditing] = useState(false);
  const [period, setPeriod] = useState<"d7" | "d30" | "all">("d30");
  const search = useSearchParams();
  const calloutsOn = useFeatures().callouts;
  const asked = search.get("tab");
  const postsOn = useFeatures().posts;
  const [picked, setTab] = useState<ProfileTab | null>(asked === "calls" || asked === "positions" || asked === "history" || asked === "posts" || asked === "overview" ? asked : null);
  // Like a social profile, it opens on the trader's posts.
  const want = picked ?? (postsOn ? "posts" : "overview");
  const tab: ProfileTab = want === "posts" && !postsOn ? "overview" : want;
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

  if (err) return <p className="py-20 text-center text-sm text-text-2">{/not set up/i.test(err) ? "Community opens soon" : err}</p>;
  if (!t) return <p className="py-20 text-center text-sm text-muted">Loading</p>;
  const p = t.profile;
  const s = t.stats[period];
  const m30 = t.stats.d30;
  const tone = m30 && m30.trades > 0 && m30.realized_usd != null ? (m30.realized_usd >= 0 ? "up" : "down") : null;

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <Link href="/community" className="self-start text-sm text-text-2 hover:text-text">
        Community
      </Link>

      <div className="overflow-hidden rounded-2xl border border-border bg-surface">
        {/* Banner: the trader's own, else the art drawn from their handle. */}
        <div className="relative aspect-[3/1] max-h-72 w-full bg-surface-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {p.banner_url ? <img src={p.banner_url} alt="" className="h-full w-full object-cover" /> : <GenBanner seed={p.handle} />}
        </div>
        <div className="px-5 pb-5">
          <div className="-mt-14 flex flex-wrap items-end justify-between gap-3 sm:-mt-20">
            <button
              type="button"
              onClick={() => live.length > 0 && setStoryOpen(true)}
              disabled={live.length === 0}
              aria-label={live.length > 0 ? "Open stories" : undefined}
              className={`rounded-full ring-4 ring-surface ${live.length > 0 ? (live[0].all_seen ? "outline-2 outline-offset-2 outline-border" : "outline-2 outline-offset-2 outline-emerald") : ""}`}
            >
              <span className="sm:hidden">
                <TraderAvatar handle={p.handle} src={p.avatar_url} size={104} tone={tone} />
              </span>
              <span className="hidden sm:block">
                <TraderAvatar handle={p.handle} src={p.avatar_url} size={144} tone={tone} />
              </span>
            </button>
            {storyOpen && live.length > 0 && <StoryViewer people={live} start={0} onClose={() => (setStoryOpen(false), stories.reload())} />}
            <div className="flex flex-wrap gap-2 pb-1">
              <ShareProfile handle={p.handle} />
              {t.own ? (
                <button type="button" onClick={() => setEditing(!editing)} className="h-9 rounded-lg border border-border px-4 text-sm text-text hover:bg-surface-2">
                  Edit profile
                </button>
              ) : (
                <>
                  <CopyTrader handle={p.handle} />
                  <FollowButton handle={p.handle} initial={t.i_follow} onChange={(on) => setT({ ...t, i_follow: on, followers: t.followers + (on ? 1 : -1) })} />
                </>
              )}
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <h1 className="truncate text-2xl font-semibold text-text sm:text-3xl">{p.display_name || `@${p.handle}`}</h1>
            <RankChip rank={rankOf(calls?.record_all)} />
            {(t.badges ?? []).map((b) => (
              <BadgeChip key={b.key} b={b} />
            ))}
          </div>
          <p className="mt-0.5 font-mono text-sm text-muted">
            @{p.handle}
            {!p.public && " · private"}
          </p>
          {p.bio && <p className="mt-3 max-w-2xl text-[15px] leading-6 whitespace-pre-line text-text">{p.bio}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-text-2">
            <FollowCounts key={t.followers} handle={p.handle} followers={t.followers} following={t.following} />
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
          {/* Their key numbers at a glance. */}
          <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border font-mono tabular-nums sm:grid-cols-4">
            <Key k="Profit, 30 days" v={m30 && m30.trades ? (m30.realized_usd == null ? "Hidden" : signed(m30.realized_usd)) : "—"} tone={!m30?.trades || m30.realized_usd == null ? "" : m30.realized_usd >= 0 ? "text-positive" : "text-negative"} />
            <Key k="Won, 30 days" v={m30 && m30.trades ? `${m30.win_rate}%` : "—"} />
            <Key k="Caller Score" v={calls?.record_30d.calls ? String(calls.record_30d.score) : "—"} sub={calls?.record_30d.calls ? `${calls.record_30d.calls} call${calls.record_30d.calls === 1 ? "" : "s"}, 30 days` : calloutsOn ? "No calls in 30 days" : undefined} />
            <Key k="Followers" v={String(t.followers)} />
          </dl>
        </div>
      </div>

      {t.own && editing && (
        <EditProfileDialog
          profile={p}
          onClose={() => setEditing(false)}
          onSaved={(np) => (setEditing(false), np.handle !== p.handle ? router.replace(`/u/${np.handle}`) : setT({ ...t, profile: np }))}
        />
      )}

      <nav className="flex gap-1 border-b border-border" aria-label="Profile">
        {(
          [
            ...(postsOn ? ([["posts", "Posts"]] as const) : []),
            ["overview", "Overview"],
            ...(calloutsOn ? ([["calls", calls?.record_all.calls ? `Calls ${calls.record_all.calls}` : "Calls"]] as const) : []),
            ["positions", "Positions"],
            ["history", "History"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            aria-current={tab === k ? "page" : undefined}
            className={`-mb-px h-11 border-b-2 px-4 text-sm transition-colors ${tab === k ? "border-emerald text-text" : "border-transparent text-text-2 hover:text-text"}`}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === "posts" && <UserPosts handle={p.handle} />}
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
        <Stats s={s} />
        {t.hidden_amounts ? (
          <p className="px-5 py-4 text-xs text-muted">This trader shows results as percentages only</p>
        ) : (
          <PnlChart daily={t.daily ?? []} days={period === "d7" ? 7 : period === "d30" ? 30 : 120} />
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
              <TradeLine key={x.id} t={x} now={now} showTrader={false} />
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
    </section>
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
function CopyTrader({ handle }: { handle: string }) {
  const auth = useAccount();
  const copies = useCopies();
  const mine = copies.find((c) => c.leader === `@${handle}`);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(25);

  if (mine) {
    return (
      <button type="button" onClick={() => removeCopy(mine.id)} className="flex h-9 items-center gap-2 rounded-lg border border-emerald/40 bg-emerald/10 px-4 text-sm text-emerald" title="Stop copying">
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
        className="flex h-9 items-center gap-2 rounded-lg border border-border px-4 text-sm text-text hover:bg-surface-2"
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
          <p className="mt-2 text-[11px] text-muted">Runs while Kixo is open. Manage it under Smart Money, Copy trading</p>
        </div>
      )}
    </div>
  );
}
