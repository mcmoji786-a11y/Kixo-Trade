"use client";
/* Stories: a picture or a line for 24 hours. A row of traders' pictures at the top of For
   You (an emerald ring while there is something unseen), a full-screen viewer that moves
   on by itself (tap the sides to go back or on, hold to pause), and adding your own. */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ImagePlus, Loader2, Plus, Trash2, X } from "lucide-react";
import { useAccount } from "@/lib/account";
import { getMe, type TraderProfile } from "@/lib/social";
import { ago, createStory, deleteStory, getStories, seeStory, STORY_MAX, type StoryPerson } from "@/lib/posts";
import { uploadPostImage } from "@/lib/profile-media";
import { pushToast } from "@/lib/toast";
import { TraderAvatar } from "../social-bits";
import { GenBanner } from "../gen-art";
import { CoinChip, PostCard, RankChip } from "./post-card";

const SHOW_MS = 6000;
export const STORY_EVENT = "kixo:story";

export function useStories(handle?: string) {
  const [people, setPeople] = useState<StoryPerson[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    getStories(handle)
      .then((r) => (setPeople(r.people), setErr(null)))
      .catch((e) => setErr(e instanceof Error ? e.message : "Could not load"));
  }, [handle]);
  useEffect(() => {
    load();
    const id = setInterval(load, 60_000);
    window.addEventListener(STORY_EVENT, load);
    return () => {
      clearInterval(id);
      window.removeEventListener(STORY_EVENT, load);
    };
  }, [load]);
  return { people, err, reload: load, setPeople };
}

export function StoriesBar() {
  const auth = useAccount();
  const { people, setPeople } = useStories();
  const [open, setOpen] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [me, setMe] = useState<TraderProfile | null>(null);
  useEffect(() => {
    if (auth.status !== "signed-in") return;
    getMe()
      .then((m) => setMe(m.profile))
      .catch(() => {});
  }, [auth.status]);

  const list = people ?? [];
  const mine = list.find((p) => p.own);
  const others = list.filter((p) => !p.own);
  const ordered = mine ? [mine, ...others] : others;
  if (!me && others.length === 0) return null;

  const markSeen = (pi: number, si: number) =>
    setPeople((cur) => {
      if (!cur) return cur;
      const person = ordered[pi];
      return cur.map((p) => (p === person ? { ...p, items: p.items.map((it, i) => (i === si ? { ...it, seen: true } : it)), all_seen: p.items.every((it, i) => i === si || it.seen) } : p));
    });

  return (
    <div className="no-scrollbar flex gap-4 overflow-x-auto px-4 py-3" aria-label="Stories">
      {me && !mine && (
        <button type="button" onClick={() => setAdding(true)} className="group flex w-[72px] shrink-0 flex-col items-center gap-1.5">
          <span className="relative rounded-full p-[3px] transition-transform duration-200 group-hover:scale-105">
            <TraderAvatar handle={me.handle} src={me.avatar_url} size={62} />
            <span className="absolute right-0 bottom-0 flex size-5 items-center justify-center rounded-full bg-emerald text-bg ring-2 ring-surface">
              <Plus size={12} strokeWidth={2.5} />
            </span>
          </span>
          <span className="w-full truncate text-center text-[11px] text-text-2">Your story</span>
        </button>
      )}
      {ordered.map((p, i) => (
        <button key={p.author.handle} type="button" onClick={() => setOpen(i)} className="group flex w-[72px] shrink-0 flex-col items-center gap-1.5" aria-label={`Stories of @${p.author.handle}`}>
          <span className={`rounded-full p-[3px] ring-2 transition-transform duration-200 group-hover:scale-105 ${p.all_seen ? "ring-border" : "ring-emerald"}`}>
            <TraderAvatar handle={p.author.handle} src={p.author.avatar_url} size={62} />
          </span>
          <span className="w-full truncate text-center text-[11px] text-text-2">{p.own ? "Your story" : p.author.display_name || p.author.handle}</span>
        </button>
      ))}
      {open != null && ordered[open] && (
        <StoryViewer people={ordered} start={open} onSeen={markSeen} onClose={() => setOpen(null)} onAdd={() => (setOpen(null), setAdding(true))} />
      )}
      {adding && <StoryComposer onClose={() => setAdding(false)} />}
      {mine && auth.status === "signed-in" && (
        <button type="button" onClick={() => setAdding(true)} className="flex w-16 shrink-0 flex-col items-center gap-1.5" aria-label="Add to your story">
          <span className="flex size-[60px] items-center justify-center rounded-full border border-dashed border-border text-text-2 hover:text-text">
            <Plus size={20} strokeWidth={1.5} />
          </span>
          <span className="text-[11px] text-text-2">Add</span>
        </button>
      )}
    </div>
  );
}

/** Full-screen stories, person after person. */
export function StoryViewer({ people, start, onClose, onSeen, onAdd }: { people: StoryPerson[]; start: number; onClose: () => void; onSeen?: (person: number, story: number) => void; onAdd?: () => void }) {
  const auth = useAccount();
  const [pi, setPi] = useState(start);
  const [si, setSi] = useState(() => Math.max(0, people[start]?.items.findIndex((s) => !s.seen) ?? 0));
  const [paused, setPaused] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const last = useRef(0);
  const person = people[pi];
  const story = person?.items[si];

  const next = useCallback(() => {
    setElapsed(0);
    if (!person) return onClose();
    if (si + 1 < person.items.length) setSi(si + 1);
    else if (pi + 1 < people.length) {
      setPi(pi + 1);
      setSi(Math.max(0, people[pi + 1].items.findIndex((s) => !s.seen)));
    } else onClose();
  }, [person, si, pi, people, onClose]);
  const prev = () => {
    setElapsed(0);
    if (si > 0) setSi(si - 1);
    else if (pi > 0) {
      setPi(pi - 1);
      setSi(0);
    }
  };

  // Mark seen once shown.
  useEffect(() => {
    if (!story || story.seen || auth.status !== "signed-in") return;
    seeStory(story.id).catch(() => {});
    onSeen?.(pi, si);
  }, [story, pi, si, auth.status, onSeen]);

  // The clock: moves on after SHOW_MS unless held.
  useEffect(() => {
    if (paused) return;
    last.current = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const dt = t - last.current;
      last.current = t;
      setElapsed((e) => {
        const n = e + dt;
        if (n >= SHOW_MS) {
          queueMicrotask(next);
          return 0;
        }
        return n;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [paused, next, pi, si]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") next();
      if (e.key === "ArrowLeft") prev();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  if (!person || !story) return null;
  const remove = async () => {
    if (!confirm("Delete this story?")) return;
    try {
      await deleteStory(story.id);
      window.dispatchEvent(new Event(STORY_EVENT));
      onClose();
    } catch (e) {
      pushToast({ tone: "bad", title: e instanceof Error ? e.message : "Could not delete" });
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black" role="dialog" aria-modal="true" aria-label={`Story by @${person.author.handle}`}>
      <div className="relative flex h-full w-full max-w-[440px] flex-col overflow-hidden bg-bg sm:h-[92vh] sm:rounded-2xl">
        {/* Progress, one bar per story */}
        <div className="absolute inset-x-0 top-0 z-20 flex gap-1 p-2">
          {person.items.map((s, i) => (
            <span key={s.id} className="h-0.5 flex-1 overflow-hidden rounded-full bg-white/25">
              <span className="block h-full bg-white" style={{ width: i < si ? "100%" : i === si ? `${(elapsed / SHOW_MS) * 100}%` : "0%" }} />
            </span>
          ))}
        </div>
        <header className="absolute inset-x-0 top-3 z-20 flex items-center gap-2 px-3 pt-2">
          <Link href={`/u/${person.author.handle}`} onClick={onClose} className="flex min-w-0 items-center gap-2">
            <TraderAvatar handle={person.author.handle} src={person.author.avatar_url} size={32} />
            <span className="truncate text-sm font-medium text-white">{person.author.display_name || `@${person.author.handle}`}</span>
          </Link>
          <RankChip rank={person.author.rank} />
          <span className="text-xs text-white/70">{ago(story.created_at)}</span>
          <span className="ml-auto flex items-center gap-1">
            {person.own && (
              <button type="button" onClick={remove} aria-label="Delete story" className="flex size-8 items-center justify-center rounded-full text-white/80 hover:bg-white/10">
                <Trash2 size={16} strokeWidth={1.5} />
              </button>
            )}
            <button type="button" onClick={onClose} aria-label="Close" className="flex size-8 items-center justify-center rounded-full text-white hover:bg-white/10">
              <X size={18} strokeWidth={1.5} />
            </button>
          </span>
        </header>

        {/* The story */}
        <div className="relative flex flex-1 items-center justify-center">
          {story.post ? (
            <div className="absolute inset-0">
              <GenBanner seed={`${person.author.handle}:${story.id}`} />
            </div>
          ) : story.image_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={story.image_url} alt="" className="max-h-full max-w-full object-contain" />
          ) : (
            <div className="absolute inset-0">
              <GenBanner seed={`${person.author.handle}:${story.id}`} />
            </div>
          )}
          {story.post && (
            <Link href={`/post/${story.post.id}`} onClick={onClose} className="relative z-10 mx-5 block max-h-[70%] w-full max-w-[360px] overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl shadow-black/60" title="Open the post">
              <PostCard post={story.post} nested />
            </Link>
          )}
          {story.body && (
            <p className={`absolute inset-x-6 z-10 text-center font-medium text-white ${story.image_url ? "bottom-28 rounded-xl bg-black/55 px-4 py-3 text-base" : "top-1/2 -translate-y-1/2 text-2xl leading-snug"}`}>{story.body}</p>
          )}
          {/* Tap zones: back on the left third, on elsewhere; hold to pause. */}
          <button type="button" aria-label="Previous" className="absolute inset-y-0 left-0 z-0 w-1/3" onClick={prev} onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)} onPointerLeave={() => setPaused(false)} />
          <button type="button" aria-label="Next" className="absolute inset-y-0 right-0 z-0 w-2/3" onClick={next} onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)} onPointerLeave={() => setPaused(false)} />
        </div>

        <footer className="absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 p-3">
          {story.coin && (
            <div className="rounded-xl bg-surface/90 backdrop-blur" onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)}>
              <CoinChip coin={story.coin} />
            </div>
          )}
          {person.own && (
            <div className="flex items-center justify-between text-xs text-white/80">
              <span>{story.views ?? 0} seen</span>
              {onAdd && (
                <button type="button" onClick={onAdd} className="rounded-full bg-white/10 px-3 py-1.5 text-white hover:bg-white/20">
                  Add another
                </button>
              )}
            </div>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/** Adding a story: a picture and/or a line, and the coin it is about. */
export function StoryComposer({ onClose }: { onClose: () => void }) {
  const auth = useAccount();
  const [image, setImage] = useState("");
  const [body, setBody] = useState("");
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  if (auth.status !== "signed-in") return null;
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setUploading(true);
    try {
      setImage(await uploadPostImage("story", f));
    } catch (e) {
      pushToast({ tone: "bad", title: e instanceof Error ? e.message : "Could not upload" });
    } finally {
      setUploading(false);
    }
  };
  const share = async () => {
    if ((!image && !body.trim()) || busy) return;
    setBusy(true);
    try {
      const mint = body.match(/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/)?.[0];
      await createStory({ image_url: image || undefined, body: body.trim(), mint });
      window.dispatchEvent(new Event(STORY_EVENT));
      pushToast({ tone: "good", title: "Shared to your story for 24 hours" });
      onClose();
    } catch (e) {
      pushToast({ tone: "bad", title: e instanceof Error ? e.message : "Could not share" });
      setBusy(false);
    }
  };
  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Add to your story" className="flex h-full w-full max-w-[440px] flex-col overflow-hidden bg-surface sm:h-auto sm:max-h-[92vh] sm:rounded-2xl sm:border sm:border-border">
        <header className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-base font-medium text-text">Your story</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="flex size-8 items-center justify-center rounded-full text-text-2 hover:bg-surface-2 hover:text-text">
            <X size={16} strokeWidth={1.5} />
          </button>
        </header>
        <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
          <button type="button" onClick={() => file.current?.click()} className="relative flex aspect-[9/14] w-full items-center justify-center overflow-hidden rounded-xl border border-dashed border-border bg-bg text-text-2 hover:text-text">
            {image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={image} alt="" className="h-full w-full object-contain" />
            ) : uploading ? (
              <Loader2 size={20} strokeWidth={1.5} className="animate-spin" />
            ) : (
              <span className="flex flex-col items-center gap-2 text-sm">
                <ImagePlus size={22} strokeWidth={1.5} />
                Add a picture, or just write below
              </span>
            )}
          </button>
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
          <label className="flex flex-col gap-1.5 text-xs text-text-2">
            A line (paste a coin address to show the coin)
            <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={STORY_MAX} rows={2} className="resize-none rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text outline-none focus:border-emerald/50" />
            <span className="self-end font-mono text-muted">{STORY_MAX - body.length}</span>
          </label>
        </div>
        <div className="border-t border-border p-4">
          <button type="button" onClick={() => void share()} disabled={(!image && !body.trim()) || busy || uploading} className="h-11 w-full rounded-full bg-text text-sm font-medium text-bg disabled:opacity-40">
            {busy ? "Sharing" : "Share for 24 hours"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
