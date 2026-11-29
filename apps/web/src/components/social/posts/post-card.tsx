"use client";
/* One post, the way social apps show it: the author (picture, name, handle, caller rank),
   the text with its $coins, @people and links made clickable, a picture, the coin as a
   live card with Quick Buy, a call with its track, a quoted post, and the actions: reply,
   repost or quote, like, share, and delete or report. */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, ExternalLink, Flag, Heart, Link2, MessageCircle, MoreHorizontal, PenLine, Repeat2, Send, Share, Trash2, UserRound } from "lucide-react";
import { ConfirmDialog, MenuItem, MenuLine, Popover, ReportDialog } from "./menu";
import { ShareToChat } from "@/components/messages/share-dialog";
import { useFeatures } from "@/lib/features";
import { useAccount, openLogin } from "@/lib/account";
import { ago, deletePost, likePost, reportPost, undoRepost, createPost, type CoinCard, type Post, type CallerRank } from "@/lib/posts";
import { usd } from "@/lib/gateway";
import { tokenHref } from "@/lib/open-token";
import { pushToast } from "@/lib/toast";
import { TraderAvatar } from "../social-bits";
import { TokenLogo } from "@/components/token/token-bits";
import { QuickBuy } from "@/components/trade/quick-buy";
import { CallCard } from "@/components/callouts/call-card";

/** The caller's earned rank as a quiet label; Top Caller carries the accent. */
export function RankChip({ rank }: { rank?: CallerRank | null }) {
  if (!rank) return null;
  const tone = rank.key === "top" ? "border-emerald/40 text-emerald" : rank.key === "pro" ? "border-text/25 text-text" : "border-border text-text-2";
  return (
    <span title={`${rank.label}: ${rank.calls} call${rank.calls === 1 ? "" : "s"}, Caller Score ${rank.score}`} className={`inline-flex h-5 shrink-0 items-center rounded border px-1.5 text-[11px] ${tone}`}>
      {rank.label}
    </span>
  );
}

/** The text with $COIN, @handle and links as links. */
function Body({ text, coin }: { text: string; coin: CoinCard | null }) {
  const parts = text.split(/(\s+)/);
  return (
    <p className="text-[15px] leading-6 break-words whitespace-pre-wrap text-text">
      {parts.map((w, i) => {
        if (/^https?:\/\/\S+$/.test(w))
          return (
            <a key={i} href={w} target="_blank" rel="noopener noreferrer nofollow ugc" className="text-emerald hover:underline">
              {w.replace(/^https?:\/\//, "").slice(0, 40)}
              {w.replace(/^https?:\/\//, "").length > 40 ? "…" : ""}
            </a>
          );
        const sym = w.match(/^\$([A-Za-z0-9]{1,12})([^A-Za-z0-9]*)$/);
        if (sym && coin && coin.symbol.toUpperCase() === sym[1].toUpperCase())
          return (
            <span key={i}>
              <Link href={tokenHref(coin.mint)} className="text-emerald hover:underline">
                ${sym[1]}
              </Link>
              {sym[2]}
            </span>
          );
        const at = w.match(/^@([a-z0-9_]{3,20})([^a-z0-9_]*)$/);
        if (at)
          return (
            <span key={i}>
              <Link href={`/u/${at[1]}`} className="text-emerald hover:underline">
                @{at[1]}
              </Link>
              {at[2]}
            </span>
          );
        return <span key={i}>{w}</span>;
      })}
    </p>
  );
}

/** The coin a post is about: picture, symbol, market cap now and its hour, Quick Buy. */
export function CoinChip({ coin }: { coin: CoinCard }) {
  const ch = coin.change_1h_pct;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-bg/40 px-3 py-2.5">
      <Link href={tokenHref(coin.mint)} className="flex min-w-0 flex-1 items-center gap-3">
        <TokenLogo src={coin.image} symbol={coin.symbol} size={36} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-text">{coin.symbol}</span>
          <span className="block font-mono text-xs text-text-2 tabular-nums">
            {coin.mc != null ? `${usd(coin.mc)} MC` : "Market cap loading"}
            {ch != null && <span className={`ml-2 ${ch >= 0 ? "text-positive" : "text-negative"}`}>{`${ch >= 0 ? "+" : ""}${ch.toFixed(1)}% 1h`}</span>}
          </span>
        </span>
      </Link>
      <QuickBuy mint={coin.mint} symbol={coin.symbol} />
    </div>
  );
}

function Picture({ src }: { src: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* A normal size, like social apps: the picture keeps its shape inside 340 px of
          height (wider pictures fill the column), and opens full size on a click. */}
      <button type="button" onClick={() => setOpen(true)} className="block w-fit max-w-full overflow-hidden rounded-xl border border-border bg-surface-2 transition-opacity hover:opacity-95" aria-label="Open picture">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" loading="lazy" className="block max-h-[340px] w-auto max-w-full object-contain" />
      </button>
      {open && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/90 p-4" onClick={() => setOpen(false)} role="dialog" aria-label="Picture">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="" className="max-h-full max-w-full rounded-lg object-contain" />
        </div>
      )}
    </>
  );
}

/** A clip: plays in the post, muted until the viewer turns the sound on. */
function Clip({ src }: { src: string }) {
  return (
    <video src={src} controls playsInline muted preload="metadata" className="block max-h-[380px] w-full max-w-full rounded-xl border border-border bg-black" onClick={(e) => e.stopPropagation()}>
      <track kind="captions" />
    </video>
  );
}

type Props = {
  post: Post;
  /** Open the reply or quote composer for this post. */
  onReply?: (p: Post) => void;
  onQuote?: (p: Post) => void;
  onGone?: (id: number) => void;
  /** A post shown inside another (a quote): no actions, smaller. */
  nested?: boolean;
  /** In a thread, the post the page is about: larger text, no link to itself. */
  focus?: boolean;
};

export function PostCard({ post, onReply, onQuote, onGone, nested = false, focus = false }: Props) {
  // A plain repost shows the original with who reposted it.
  if (post.kind === "repost" && post.original) {
    return (
      <div>
        <p className="flex items-center gap-2 px-4 pt-3 pl-12 text-xs text-text-2">
          <Repeat2 size={14} strokeWidth={1.5} />
          <Link href={`/u/${post.author.handle}`} className="hover:underline">
            {post.own ? "You" : post.author.display_name || `@${post.author.handle}`} reposted
          </Link>
        </p>
        <PostCard post={post.original} onReply={onReply} onQuote={onQuote} onGone={() => onGone?.(post.id)} />
      </div>
    );
  }
  return <OnePost post={post} onReply={onReply} onQuote={onQuote} onGone={onGone} nested={nested} focus={focus} />;
}

function OnePost({ post, onReply, onQuote, onGone, nested, focus }: Props) {
  const router = useRouter();
  const a = post.author;
  const open = () => !focus && !nested && router.push(`/post/${post.id}`);
  // Clicks on links and buttons inside do their own thing.
  const onCardClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("a,button,video,[role=dialog]")) return;
    if (window.getSelection()?.toString()) return;
    open();
  };
  return (
    <article onClick={onCardClick} className={`flex gap-3 ${nested ? "rounded-xl border border-border p-3" : "px-4 py-3"} ${!focus && !nested ? "cursor-pointer transition-colors hover:bg-surface-2/40" : ""}`}>
      {!nested && (
        <Link href={`/u/${a.handle}`} className="shrink-0" aria-label={`@${a.handle}`}>
          <TraderAvatar handle={a.handle} src={a.avatar_url} size={focus ? 52 : 46} />
        </Link>
      )}
      <div className="min-w-0 flex-1">
        <header className="flex min-w-0 items-center gap-1.5 text-sm">
          {nested && <TraderAvatar handle={a.handle} src={a.avatar_url} size={20} />}
          <Link href={`/u/${a.handle}`} className="truncate font-medium text-text hover:underline">
            {a.display_name || `@${a.handle}`}
          </Link>
          <span className="truncate font-mono text-xs text-muted">@{a.handle}</span>
          <RankChip rank={a.rank} />
          <span className="shrink-0 text-xs text-muted" title={new Date(post.created_at * 1000).toLocaleString()}>
            · {ago(post.created_at)}
          </span>
        </header>
        {post.reply_to_handle && (
          <p className="mt-0.5 text-xs text-muted">
            Replying to{" "}
            <Link href={`/u/${post.reply_to_handle}`} className="text-emerald hover:underline">
              @{post.reply_to_handle}
            </Link>
          </p>
        )}
        <div className={`mt-1.5 flex flex-col gap-2.5 ${focus ? "text-base" : ""}`}>
          {post.body && <Body text={post.body} coin={post.coin} />}
          {post.image_url && <Picture src={post.image_url} />}
          {post.video_url && <Clip src={post.video_url} />}
          {post.call ? (
            <div className="overflow-hidden rounded-xl border border-emerald/30">
              <CallCard c={post.call} />
            </div>
          ) : (
            post.coin && <CoinChip coin={post.coin} />
          )}
          {post.kind === "quote" && post.original && <PostCard post={post.original} nested />}
        </div>
        {!nested && <Actions post={post} onReply={onReply} onQuote={onQuote} onGone={onGone} />}
      </div>
    </article>
  );
}

function Actions({ post, onReply, onQuote, onGone }: Props) {
  const auth = useAccount();
  const router = useRouter();
  const signedIn = auth.status === "signed-in";
  const [liked, setLiked] = useState(post.liked);
  const [likes, setLikes] = useState(post.likes);
  const [reposted, setReposted] = useState(post.reposted);
  const [reposts, setReposts] = useState(post.reposts);
  const [open, setOpen] = useState<{ kind: "repost" | "more"; at: HTMLElement } | null>(null);
  const menu = open?.kind ?? null;
  const setMenu = (k: null) => setOpen(k);
  const toggle = (kind: "repost" | "more") => (e: React.MouseEvent<HTMLButtonElement>) => setOpen(open?.kind === kind ? null : { kind, at: e.currentTarget });
  const [dialog, setDialog] = useState<null | "delete" | "report" | "share">(null);
  const chatOn = useFeatures().messages;
  const need = () => {
    if (signedIn) return true;
    openLogin("/community");
    return false;
  };

  const like = async () => {
    if (!need()) return;
    const on = !liked;
    setLiked(on);
    setLikes((n) => n + (on ? 1 : -1));
    try {
      await likePost(post.id, on);
    } catch (e) {
      setLiked(!on);
      setLikes((n) => n + (on ? -1 : 1));
      pushToast({ tone: "bad", title: e instanceof Error ? e.message : "Could not like" });
    }
  };
  const repost = async () => {
    setMenu(null);
    if (!need()) return;
    try {
      if (reposted) {
        await undoRepost(post.id);
        setReposted(false);
        setReposts((n) => Math.max(0, n - 1));
        pushToast({ tone: "good", title: "Repost removed" });
      } else {
        await createPost({ body: "", repost_of: post.id });
        setReposted(true);
        setReposts((n) => n + 1);
        pushToast({ tone: "good", title: "Reposted to your followers" });
      }
    } catch (e) {
      pushToast({ tone: "bad", title: e instanceof Error ? e.message : "Could not repost" });
    }
  };
  const link = `${typeof location !== "undefined" ? location.origin : ""}/post/${post.id}`;
  const copy = async (text: string, done: string) => {
    setMenu(null);
    try {
      await navigator.clipboard.writeText(text);
      pushToast({ tone: "good", title: done });
    } catch {}
  };
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ url: link, title: `@${post.author.handle} on Kixo` });
      else await copy(link, "Link copied");
    } catch {}
  };

  const btn = "flex h-9 items-center gap-1.5 rounded-full px-2.5 text-[13px] tabular-nums transition-colors active:scale-95";
  return (
    <div className="relative mt-2 -ml-2 flex max-w-md items-center justify-between text-text-2">
      <button type="button" onClick={() => need() && onReply?.(post)} className={`${btn} hover:bg-emerald/10 hover:text-emerald`} aria-label="Reply" title="Reply">
        <MessageCircle size={17} strokeWidth={1.75} />
        {post.replies > 0 && post.replies}
      </button>
      <button
        type="button"
        onClick={toggle("repost")}
        aria-expanded={menu === "repost"}
        className={`${btn} ${reposted ? "text-positive" : ""} ${menu === "repost" ? "bg-positive/10 text-positive" : ""} hover:bg-positive/10 hover:text-positive`}
        aria-label="Repost or quote"
        title="Repost"
      >
        <Repeat2 key={reposted ? "on" : "off"} size={17} strokeWidth={1.75} className={reposted ? "pop" : ""} />
        {reposts > 0 && reposts}
      </button>
      <button type="button" onClick={like} className={`${btn} ${liked ? "text-negative" : ""} hover:bg-negative/10 hover:text-negative`} aria-label={liked ? "Unlike" : "Like"} aria-pressed={liked} title="Like">
        <Heart key={liked ? "on" : "off"} size={17} strokeWidth={1.75} fill={liked ? "currentColor" : "none"} className={liked ? "pop" : ""} />
        {likes > 0 && likes}
      </button>
      <button type="button" onClick={share} className={`${btn} hover:bg-surface-3 hover:text-text`} aria-label="Share" title="Share">
        <Share size={17} strokeWidth={1.75} />
      </button>
      <button type="button" onClick={toggle("more")} aria-expanded={menu === "more"} className={`${btn} ${menu === "more" ? "bg-surface-3 text-text" : ""} hover:bg-surface-3 hover:text-text`} aria-label="More" title="More">
        <MoreHorizontal size={17} strokeWidth={1.75} />
      </button>

      {menu === "repost" && (
        <Popover anchor={open?.at ?? null} onClose={() => setMenu(null)} label="Repost">
          <MenuItem
            icon={<Repeat2 size={17} strokeWidth={1.75} />}
            label={reposted ? "Undo repost" : "Repost"}
            hint={reposted ? "Take it off your profile and followers' feeds" : "Share it with your followers as it is"}
            on={reposted}
            onClick={() => void repost()}
          />
          <MenuItem icon={<PenLine size={17} strokeWidth={1.75} />} label="Quote" hint="Repost it with your own take on top" onClick={() => (setMenu(null), need() && onQuote?.(post))} />
        </Popover>
      )}
      {menu === "more" && (
        <Popover anchor={open?.at ?? null} onClose={() => setMenu(null)} align="right" label="More">
          <MenuItem icon={<ExternalLink size={17} strokeWidth={1.75} />} label="Open post" hint="The post with all its replies" onClick={() => (setMenu(null), router.push(`/post/${post.id}`))} />
          <MenuItem icon={<Link2 size={17} strokeWidth={1.75} />} label="Copy link" onClick={() => void copy(link, "Link copied")} />
          {chatOn && <MenuItem icon={<Send size={17} strokeWidth={1.75} />} label="Send in a message" hint="Share it in a chat" onClick={() => (setMenu(null), need() && setDialog("share"))} />}
          {post.coin && <MenuItem icon={<Copy size={17} strokeWidth={1.75} />} label={`Copy ${post.coin.symbol} address`} onClick={() => void copy(post.coin!.mint, "Coin address copied")} />}
          {!post.own && <MenuItem icon={<UserRound size={17} strokeWidth={1.75} />} label={`View @${post.author.handle}`} hint="Their profile, posts and calls" onClick={() => (setMenu(null), router.push(`/u/${post.author.handle}`))} />}
          <MenuLine />
          {post.own ? (
            <MenuItem icon={<Trash2 size={17} strokeWidth={1.75} />} label="Delete post" hint="Its replies and reposts go with it" danger onClick={() => (setMenu(null), setDialog("delete"))} />
          ) : (
            <MenuItem icon={<Flag size={17} strokeWidth={1.75} />} label="Report post" hint="Scam, spam or abuse" danger onClick={() => (setMenu(null), need() && setDialog("report"))} />
          )}
        </Popover>
      )}
      {dialog === "delete" && (
        <ConfirmDialog
          title="Delete this post?"
          body="It is removed for everyone, with its replies and reposts. This cannot be undone."
          action="Delete"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            try {
              await deletePost(post.id);
              pushToast({ tone: "good", title: "Post deleted" });
              onGone?.(post.id);
            } catch (e) {
              pushToast({ tone: "bad", title: e instanceof Error ? e.message : "Could not delete" });
            }
          }}
        />
      )}
      {dialog === "share" && <ShareToChat postId={post.id} onClose={() => setDialog(null)} />}
      {dialog === "report" && (
        <ReportDialog
          onClose={() => setDialog(null)}
          onSend={async (reason) => {
            try {
              await reportPost(post.id, reason);
              pushToast({ tone: "good", title: "Thanks, Kixo will look at it" });
            } catch (e) {
              pushToast({ tone: "bad", title: e instanceof Error ? e.message : "Could not report" });
            }
          }}
        />
      )}
    </div>
  );
}
