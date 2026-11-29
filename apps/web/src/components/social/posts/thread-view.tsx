"use client";
/* One post with its thread: the post it replies to above, the post larger, a reply box,
   and the replies under it. /post/[id] */
import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getThread, markSeen, POSTED_EVENT, type Post } from "@/lib/posts";
import { useAccount } from "@/lib/account";
import { Composer, ComposerDialog } from "./composer";
import { PostCard } from "./post-card";

export function ThreadView() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = Number(params?.id);
  const [data, setData] = useState<{ post: Post; parent: Post | null; replies: Post[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const auth = useAccount();
  const [dialog, setDialog] = useState<{ kind: "reply"; to: Post } | { kind: "quote"; of: Post } | null>(null);

  // Opening a post counts as seeing it.
  useEffect(() => {
    if (auth.status === "signed-in" && Number.isFinite(id)) void markSeen([id]).catch(() => {});
  }, [id, auth.status]);

  const load = useCallback(() => {
    if (!Number.isFinite(id)) return;
    getThread(id)
      .then((r) => (setData(r), setErr(null)))
      .catch((e) => setErr(e instanceof Error ? e.message : "Could not load"));
  }, [id]);
  useEffect(() => {
    load();
    window.addEventListener(POSTED_EVENT, load);
    const t = setInterval(load, 30_000);
    return () => {
      window.removeEventListener(POSTED_EVENT, load);
      clearInterval(t);
    };
  }, [load]);

  return (
    <section className="mx-auto flex w-full max-w-2xl flex-col gap-3">
      <button type="button" onClick={() => (history.length > 1 ? router.back() : router.push("/community"))} className="flex items-center gap-2 self-start text-sm text-text-2 hover:text-text">
        <ArrowLeft size={16} strokeWidth={1.5} />
        Back
      </button>
      {err ? (
        <p className="rounded-xl border border-border bg-surface px-6 py-12 text-center text-sm text-text-2">{err}</p>
      ) : !data ? (
        <p className="rounded-xl border border-border bg-surface px-6 py-12 text-center text-sm text-muted">Loading</p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-surface">
          {data.parent && (
            <div className="border-b border-border">
              <PostCard post={data.parent} onReply={(to) => setDialog({ kind: "reply", to })} onQuote={(of) => setDialog({ kind: "quote", of })} />
            </div>
          )}
          <PostCard post={data.post} focus onReply={(to) => setDialog({ kind: "reply", to })} onQuote={(of) => setDialog({ kind: "quote", of })} onGone={() => router.push("/community")} />
          <div className="border-y border-border">
            <Composer mode={{ kind: "reply", to: data.post }} compact />
          </div>
          {data.replies.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted">No replies yet</p>
          ) : (
            <ul className="divide-y divide-border">
              {data.replies.map((r) => (
                <li key={r.id}>
                  <PostCard post={r} onReply={(to) => setDialog({ kind: "reply", to })} onQuote={(of) => setDialog({ kind: "quote", of })} onGone={load} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {dialog && <ComposerDialog mode={dialog} onClose={() => setDialog(null)} />}
    </section>
  );
}
