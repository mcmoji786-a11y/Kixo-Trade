"use client";
/* Writing a post, a reply or a quote: text (500 characters), one picture, and the coin it
   is about (a contract address in the text, or $SYMBOL for a coin Kixo knows). With a
   contract address the post can also be a call: Kixo then scores it from the live market
   for 7 days (the Callouts rules apply: a public profile, 5 trades, one call every 6
   hours), and the post shows the call's track. */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Clapperboard, ImagePlus, Loader2, Megaphone, X } from "lucide-react";
import { useAccount, openLogin } from "@/lib/account";
import { useFeatures } from "@/lib/features";
import { getMe, type TraderProfile } from "@/lib/social";
import { makeCall } from "@/lib/callouts";
import { BODY_MAX, createPost, POSTED_EVENT, type Post } from "@/lib/posts";
import { uploadPostImage, uploadPostVideo } from "@/lib/profile-media";
import { pushToast } from "@/lib/toast";
import { TraderAvatar } from "../social-bits";
import { PostCard } from "./post-card";

const MINT_RE = /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/;

function useMyProfile() {
  const auth = useAccount();
  const [p, setP] = useState<TraderProfile | null>(null);
  useEffect(() => {
    if (auth.status !== "signed-in") return;
    let alive = true;
    getMe()
      .then((m) => alive && setP(m.profile))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [auth.status]);
  return auth.status === "signed-in" ? p : null;
}

type Mode = { kind: "post" } | { kind: "reply"; to: Post } | { kind: "quote"; of: Post };

export function Composer({ mode = { kind: "post" }, onPosted, autoFocus = false, compact = false }: { mode?: Mode; onPosted?: (p: Post) => void; autoFocus?: boolean; compact?: boolean }) {
  const auth = useAccount();
  const me = useMyProfile();
  const calloutsOn = useFeatures().callouts;
  const [body, setBody] = useState("");
  const [image, setImage] = useState("");
  const [video, setVideo] = useState("");
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asCall, setAsCall] = useState(false);
  const [target, setTarget] = useState("");
  const [stop, setStop] = useState("");
  const [focused, setFocused] = useState(autoFocus);
  const file = useRef<HTMLInputElement>(null);
  const clip = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (autoFocus) area.current?.focus();
  }, [autoFocus]);
  // The box grows with the text.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
  }, [body]);

  if (auth.status !== "signed-in") {
    if (compact) return null;
    return (
      <div className="flex items-center justify-between gap-3 px-4 py-4">
        <p className="text-sm text-text-2">Sign in to post, reply and share your calls</p>
        <button type="button" onClick={() => openLogin("/community")} className="h-9 rounded-full bg-text px-4 text-sm font-medium text-bg hover:opacity-90">
          Sign in
        </button>
      </div>
    );
  }

  const mint = body.match(MINT_RE)?.[0] ?? null;
  const left = BODY_MAX - body.length;
  const canCall = calloutsOn && mode.kind === "post" && !!mint;
  const calling = canCall && asCall;
  const ready = (body.trim().length > 0 || !!image || !!video) && left >= 0 && !busy && !uploading;
  const hasMedia = !!image || !!video;

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setUploading(true);
    try {
      if (f.type.startsWith("video/")) setVideo(await uploadPostVideo(f));
      else setImage(await uploadPostImage("post", f));
    } catch (e) {
      pushToast({ tone: "bad", title: e instanceof Error ? e.message : "Could not upload" });
    } finally {
      setUploading(false);
      if (file.current) file.current.value = "";
      if (clip.current) clip.current.value = "";
    }
  };

  const send = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      let callout_id: number | undefined;
      if (calling && mint) {
        const t = Number(target);
        const s = Number(stop);
        const call = await makeCall({ mint, note: body.replace(mint, "").trim().slice(0, 280), ...(target && t > 1 ? { target_x: t } : {}), ...(stop && s > 0 ? { stop_pct: s } : {}) });
        callout_id = call.id;
        window.dispatchEvent(new Event("kixo:callout"));
      }
      const p = await createPost({
        body: body.trim(),
        image_url: image || undefined,
        video_url: video || undefined,
        mint: mint ?? undefined,
        ...(mode.kind === "reply" ? { reply_to: mode.to.id } : {}),
        ...(mode.kind === "quote" ? { repost_of: mode.of.id } : {}),
        ...(callout_id ? { callout_id } : {}),
      });
      setBody("");
      setImage("");
      setVideo("");
      setAsCall(false);
      setTarget("");
      setStop("");
      window.dispatchEvent(new CustomEvent(POSTED_EVENT, { detail: p }));
      onPosted?.(p);
      if (calling) pushToast({ tone: "good", title: "Posted, and your call is being scored", body: "Kixo follows the coin for 7 days" });
    } catch (e) {
      pushToast({ tone: "bad", title: e instanceof Error ? e.message : "Could not post" });
    } finally {
      setBusy(false);
    }
  };

  const placeholder = mode.kind === "reply" ? `Reply to @${mode.to.author.handle}` : mode.kind === "quote" ? "Add your take" : "What are you trading? Paste a coin address or write $SYMBOL";
  const open = focused || body.length > 0 || hasMedia;
  return (
    <div className="flex gap-3 px-4 py-3">
      {me ? <TraderAvatar handle={me.handle} src={me.avatar_url} size={compact ? 36 : 44} /> : <span className="size-11 shrink-0 rounded-full bg-surface-3" />}
      <div className="min-w-0 flex-1">
        <textarea
          ref={area}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onFocus={() => setFocused(true)}
          onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && void send()}
          maxLength={BODY_MAX + 50}
          rows={compact && !open ? 1 : 2}
          placeholder={placeholder}
          aria-label={placeholder}
          className="block w-full resize-none bg-transparent py-2 text-[15px] leading-6 text-text outline-none placeholder:text-muted"
        />
        {image && (
          <div className="relative mt-2 overflow-hidden rounded-xl border border-border">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image} alt="" className="max-h-80 w-full object-cover" />
            <button type="button" onClick={() => setImage("")} aria-label="Remove picture" className="absolute top-2 right-2 flex size-8 items-center justify-center rounded-full bg-black/60 text-text hover:bg-black/80">
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>
        )}
        {video && (
          <div className="relative mt-2 w-full overflow-hidden rounded-xl border border-border bg-black">
            <video src={video} controls playsInline muted className="max-h-80 w-full">
              <track kind="captions" />
            </video>
            <button type="button" onClick={() => setVideo("")} aria-label="Remove video" className="absolute top-2 right-2 flex size-8 items-center justify-center rounded-full bg-black/60 text-text hover:bg-black/80">
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>
        )}
        {mode.kind === "quote" && (
          <div className="mt-2">
            <PostCard post={mode.of} nested />
          </div>
        )}
        {calling && (
          <div className="mt-2 grid grid-cols-2 gap-2 rounded-xl border border-emerald/30 bg-emerald/5 p-3 text-xs text-text-2">
            <p className="col-span-2 text-text">This post is a call. Kixo records the market cap now and scores it for 7 days</p>
            <label className="flex flex-col gap-1">
              Take profit (optional)
              <span className="flex h-9 items-center rounded-lg border border-border bg-bg px-2.5">
                <input value={target} onChange={(e) => setTarget(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="3" inputMode="decimal" className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none" />
                <span className="text-muted">x</span>
              </span>
            </label>
            <label className="flex flex-col gap-1">
              Stop (optional)
              <span className="flex h-9 items-center rounded-lg border border-border bg-bg px-2.5">
                <span className="text-muted">−</span>
                <input value={stop} onChange={(e) => setStop(e.target.value.replace(/[^0-9]/g, ""))} placeholder="40" inputMode="numeric" className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none" />
                <span className="text-muted">%</span>
              </span>
            </label>
          </div>
        )}
        {open && (
          <div className="mt-2 flex items-center gap-1 border-t border-border pt-2">
            <button type="button" onClick={() => file.current?.click()} disabled={uploading || hasMedia} title="Add a picture" className="flex size-9 items-center justify-center rounded-full text-emerald transition-colors hover:bg-emerald/10 disabled:opacity-40" aria-label="Add a picture">
              {uploading ? <Loader2 size={18} strokeWidth={1.5} className="animate-spin" /> : <ImagePlus size={18} strokeWidth={1.75} />}
            </button>
            <button type="button" onClick={() => clip.current?.click()} disabled={uploading || hasMedia} title="Add a video (MP4 or WebM, 30 MB, 3 minutes)" className="flex size-9 items-center justify-center rounded-full text-emerald transition-colors hover:bg-emerald/10 disabled:opacity-40" aria-label="Add a video">
              <Clapperboard size={18} strokeWidth={1.75} />
            </button>
            <input ref={clip} type="file" accept="video/mp4,video/webm" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
            {calloutsOn && mode.kind === "post" && (
              <button
                type="button"
                onClick={() => setAsCall(!asCall)}
                disabled={!canCall}
                aria-pressed={calling}
                title={canCall ? "Make this post a call: Kixo scores it from the live market" : "Paste the coin's address to make it a call"}
                className={`flex h-9 items-center gap-1.5 rounded-full px-3 text-xs transition-colors disabled:opacity-40 ${calling ? "bg-emerald/15 text-emerald" : "text-text-2 hover:bg-surface-2 hover:text-text"}`}
              >
                <Megaphone size={16} strokeWidth={1.5} />
                {calling ? "Call on" : "Make it a call"}
              </button>
            )}
            <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
            <span className={`ml-auto font-mono text-xs tabular-nums ${left < 0 ? "text-negative" : left < 40 ? "text-warning" : "text-muted"}`}>{left}</span>
            <button type="button" onClick={() => void send()} disabled={!ready} className="ml-2 h-9 rounded-full bg-text px-5 text-sm font-medium text-bg transition-opacity disabled:opacity-40">
              {busy ? "Posting" : mode.kind === "reply" ? "Reply" : "Post"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** The composer in a dialog: replying or quoting from a feed. */
export function ComposerDialog({ mode, onClose }: { mode: Mode; onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-black/70 px-0 pt-0 sm:px-4 sm:pt-20" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={mode.kind === "reply" ? "Reply" : "Quote"} className="w-full max-w-xl overflow-hidden rounded-b-2xl border border-border bg-surface sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-border px-4 py-2">
          <button type="button" onClick={onClose} aria-label="Close" className="flex size-8 items-center justify-center rounded-full text-text-2 hover:bg-surface-2 hover:text-text">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>
        {mode.kind === "reply" && (
          <div className="border-b border-border">
            <PostCard post={mode.to} nested />
          </div>
        )}
        <Composer mode={mode} autoFocus onPosted={onClose} />
      </div>
    </div>,
    document.body,
  );
}
