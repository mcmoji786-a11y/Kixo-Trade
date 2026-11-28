"use client";
/* Admin, reported posts: every post someone reported, most reported first, with the
   reasons given. A post reported by 5 people is already hidden; the admin hides or shows
   any of them (gateway posts.rs). */
import { useEffect, useState } from "react";
import Link from "next/link";
import { adminFetch } from "@/lib/admin";
import { pushToast } from "@/lib/toast";
import type { Post } from "@/lib/posts";
import { PostCard } from "@/components/social/posts/post-card";

type Reported = Post & { reports: number; reasons: string[]; hidden: boolean };

export function PostsAdmin() {
  const [items, setItems] = useState<Reported[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    adminFetch<{ items: Reported[] }>("/admin/posts/reported")
      .then((r) => setItems(r.items))
      .catch((e) => setErr(e instanceof Error ? e.message : "Could not load"));
  }, []);

  const set = async (id: number, hidden: boolean) => {
    try {
      await adminFetch(`/admin/posts/${id}/hide`, { method: "POST", body: { hidden } });
      setItems((cur) => (cur ?? []).map((p) => (p.id === id ? { ...p, hidden } : p)));
      pushToast({ tone: "good", title: hidden ? "Post hidden" : "Post shown again" });
    } catch (e) {
      pushToast({ tone: "bad", title: e instanceof Error ? e.message : "Could not change" });
    }
  };

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-text">Reported posts</h1>
        <p className="mt-1 text-sm text-text-2">Posts people reported, most reported first. Five reports hide a post until you decide</p>
      </div>
      {err ? (
        <p className="text-sm text-negative">{err}</p>
      ) : !items ? (
        <p className="text-sm text-muted">Loading</p>
      ) : items.length === 0 ? (
        <p className="rounded-xl border border-border bg-surface px-6 py-10 text-center text-sm text-text-2">Nothing reported</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((p) => (
            <li key={p.id} className="overflow-hidden rounded-xl border border-border bg-surface">
              <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2.5 text-sm">
                <span className="font-mono text-text">{p.reports} report{p.reports === 1 ? "" : "s"}</span>
                <span className={p.hidden ? "text-warning" : "text-text-2"}>{p.hidden ? "Hidden" : "Visible"}</span>
                <Link href={`/post/${p.id}`} className="text-text-2 hover:text-text hover:underline">
                  Open
                </Link>
                <button type="button" onClick={() => void set(p.id, !p.hidden)} className="ml-auto h-8 rounded-lg border border-border px-3 text-sm text-text hover:bg-surface-2">
                  {p.hidden ? "Show again" : "Hide"}
                </button>
              </div>
              {p.reasons.length > 0 && <p className="border-b border-border px-4 py-2 text-xs text-text-2">Reasons: {p.reasons.join(" · ")}</p>}
              <PostCard post={p} nested />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
