"use client";
/* For You in Community: stories on top, the composer, then the posts: For You (ranked by
   what people like, reply to and repost, people you follow lifted, good callers' calls
   higher), Following, or Latest. New posts appear at once; more load at the end. */
import { useCallback, useEffect, useRef, useState } from "react";
import { MessageSquare } from "lucide-react";
import { useAccount, openLogin } from "@/lib/account";
import { getPosts, getUserPosts, markSeen, POSTED_EVENT, type FeedTab, type Post } from "@/lib/posts";

/** Posts already counted in this tab, so scrolling back does not send them again. */
const SEEN = new Set<number>();
const seenIds = () => SEEN;
import { Composer, ComposerDialog } from "./composer";
import { PostCard } from "./post-card";
import { StoriesBar } from "./stories";

type Dialog = { kind: "reply"; to: Post } | { kind: "quote"; of: Post } | null;

const segment = (on: boolean) => `-mb-px h-12 flex-1 border-b-2 text-[15px] transition-colors hover:bg-surface-2/50 ${on ? "border-emerald font-medium text-text" : "border-transparent text-text-2 hover:text-text"}`;

/** A list of posts with paging, replies and quotes in a dialog, and removal on delete. */
function PostList({ load, empty, reloadKey }: { load: (cursor?: number) => Promise<{ items: Post[]; more: boolean }>; empty: React.ReactNode; reloadKey: string }) {
  const [items, setItems] = useState<Post[] | null>(null);
  const [more, setMore] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [page, setPage] = useState(0);
  const loading = useRef(false);
  const list = useRef<HTMLUListElement>(null);
  const auth = useAccount();

  // Posts that come on screen are counted as seen, sent a few at a time.
  useEffect(() => {
    if (auth.status !== "signed-in" || !list.current || !items?.length) return;
    const queue = new Set<number>();
    const sent = seenIds();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = Number((e.target as HTMLElement).dataset.postId);
          if (e.isIntersecting && id && !sent.has(id)) queue.add(id);
        }
      },
      { threshold: 0.6 },
    );
    list.current.querySelectorAll("[data-post-id]").forEach((el) => io.observe(el));
    const flush = () => {
      if (!queue.size) return;
      const ids = [...queue].slice(0, 50);
      ids.forEach((id) => (queue.delete(id), sent.add(id)));
      void markSeen(ids).catch(() => {});
    };
    const t = setInterval(flush, 4000);
    return () => {
      io.disconnect();
      clearInterval(t);
      flush();
    };
  }, [items, auth.status]);

  const first = useCallback(() => {
    load()
      .then((r) => (setItems(r.items), setMore(r.more), setErr(null), setPage(0)))
      .catch((e) => setErr(e instanceof Error ? e.message : "Could not load"));
  }, [load]);

  useEffect(() => {
    first();
    const id = setInterval(first, 60_000);
    // Your own new post goes on top at once.
    const posted = (e: Event) => {
      const p = (e as CustomEvent<Post>).detail;
      if (p && !p.reply_to) setItems((cur) => [p, ...(cur ?? []).filter((x) => x.id !== p.id)]);
    };
    window.addEventListener(POSTED_EVENT, posted);
    return () => {
      clearInterval(id);
      window.removeEventListener(POSTED_EVENT, posted);
    };
  }, [first, reloadKey]);

  const older = async () => {
    if (loading.current || !items?.length) return;
    loading.current = true;
    try {
      const cursor = reloadKey.startsWith("foryou") ? page + 1 : items.at(-1)!.id;
      const r = await load(cursor);
      setItems((cur) => {
        const have = new Set((cur ?? []).map((p) => p.id));
        return [...(cur ?? []), ...r.items.filter((p) => !have.has(p.id))];
      });
      setMore(r.more);
      setPage((n) => n + 1);
    } finally {
      loading.current = false;
    }
  };
  const gone = (id: number) => setItems((cur) => (cur ?? []).filter((p) => p.id !== id && p.original?.id !== id));

  if (err) return <p className="px-6 py-12 text-center text-sm text-muted">{err}</p>;
  if (!items) return <p className="px-6 py-12 text-center text-sm text-muted">Loading</p>;
  return (
    <>
      {items.length === 0 ? (
        empty
      ) : (
        <ul ref={list} className="divide-y divide-border">
          {items.map((p, i) => (
            <li key={p.id} data-post-id={p.original?.id ?? p.id} className="fade-up" style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}>
              <PostCard post={p} onReply={(to) => setDialog({ kind: "reply", to })} onQuote={(of) => setDialog({ kind: "quote", of })} onGone={gone} />
            </li>
          ))}
        </ul>
      )}
      {more && (
        <div className="border-t border-border p-3 text-center">
          <button type="button" onClick={() => void older()} className="h-9 rounded-full px-4 text-sm text-text-2 hover:bg-surface-2 hover:text-text">
            Show more
          </button>
        </div>
      )}
      {dialog && <ComposerDialog mode={dialog} onClose={() => setDialog(null)} />}
    </>
  );
}

/** `tab` set: that feed only, its choice made by the page's own tabs. */
export function PostsFeed({ tab: fixed }: { tab?: FeedTab } = {}) {
  const auth = useAccount();
  const [picked, setTab] = useState<FeedTab>("foryou");
  const tab = fixed ?? picked;
  const load = useCallback((cursor?: number) => getPosts(tab, cursor), [tab]);
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className={`flex border-b border-border ${fixed ? "hidden" : ""}`} role="tablist" aria-label="Posts">
        {(
          [
            ["foryou", "For you"],
            ["following", "Following"],
            ["latest", "Latest"],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => (k === "following" && auth.status !== "signed-in" ? openLogin("/community") : setTab(k))} className={segment(tab === k)}>
            {label}
          </button>
        ))}
      </div>
      <div className="border-b border-border">
        <StoriesBar />
      </div>
      <div className="border-b border-border" data-composer>
        <Composer />
      </div>
      <PostList
        key={tab}
        reloadKey={tab}
        load={load}
        empty={
          <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
            <MessageSquare size={20} strokeWidth={1.5} className="text-muted" />
            <p className="text-sm text-text-2">{tab === "following" ? "No posts yet from the traders you follow" : "No posts yet. Be the first: share a coin you are watching"}</p>
          </div>
        }
      />
    </section>
  );
}

/** A trader's posts (or replies) on their profile. */
export function UserPosts({ handle, only }: { handle: string; only?: "posts" | "replies" }) {
  const [pickedReplies, setReplies] = useState(false);
  const replies = only ? only === "replies" : pickedReplies;
  const load = useCallback((cursor?: number) => getUserPosts(handle, replies, cursor), [handle, replies]);
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className={`flex border-b border-border ${only ? "hidden" : ""}`} role="tablist" aria-label="Posts">
        <button type="button" role="tab" aria-selected={!replies} onClick={() => setReplies(false)} className={segment(!replies)}>
          Posts
        </button>
        <button type="button" role="tab" aria-selected={replies} onClick={() => setReplies(true)} className={segment(replies)}>
          Replies
        </button>
      </div>
      <PostList key={`${handle}:${replies}`} reloadKey={`u:${handle}:${replies}`} load={load} empty={<p className="px-6 py-12 text-center text-sm text-muted">{replies ? "No replies yet" : "No posts yet"}</p>} />
    </section>
  );
}
