"use client";
/* A trader's links as a row of quiet buttons (X, Telegram, Discord, YouTube, TikTok, a
   website), and the profile editor in a dialog. Every link opens in a new tab with
   nofollow; a Discord username (not an invite) copies to the clipboard instead. */
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Globe, Send, X as Close } from "lucide-react";
import type { TraderProfile } from "@/lib/social";
import { pushToast } from "@/lib/toast";
import { XGlyph } from "./profile-parts";
import { ProfileForm } from "./profile-form";

const glyph = (d: string) =>
  function Glyph() {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={d} />
      </svg>
    );
  };
const DiscordGlyph = glyph(
  "M20.3 4.4A19.6 19.6 0 0 0 15.4 3l-.6 1.3a18.2 18.2 0 0 0-5.5 0L8.7 3a19.5 19.5 0 0 0-4.9 1.5C.7 9.1-.2 13.6.3 18.1a19.8 19.8 0 0 0 6 3l1.3-2.1a12.8 12.8 0 0 1-2-1l.5-.4a14 14 0 0 0 12 0l.5.4c-.6.4-1.3.7-2 1l1.3 2.1a19.7 19.7 0 0 0 6-3c.5-5.2-.9-9.7-3.6-13.7ZM8.5 15.3c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Zm7 0c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Z",
);
const YoutubeGlyph = glyph("M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2 31 31 0 0 0 0 12a31 31 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1A31 31 0 0 0 24 12a31 31 0 0 0-.5-5.8ZM9.6 15.6V8.4l6.2 3.6-6.2 3.6Z");
const TiktokGlyph = glyph("M16.6 5.8A4.3 4.3 0 0 1 15.5 3h-3.1v12.4a2.6 2.6 0 1 1-2.6-2.6c.3 0 .5 0 .8.1V9.7a5.8 5.8 0 1 0 5 5.7V9.1a7.4 7.4 0 0 0 4.3 1.4V7.4a4.3 4.3 0 0 1-3.3-1.6Z");

type Item = { key: string; label: string; href?: string; copy?: string; Icon: () => React.ReactNode };

function items(p: TraderProfile): Item[] {
  const out: Item[] = [];
  if (p.x_handle) out.push({ key: "x", label: `@${p.x_handle}`, href: `https://x.com/${p.x_handle}`, Icon: XGlyph });
  if (p.telegram) out.push({ key: "tg", label: p.telegram, href: `https://t.me/${p.telegram}`, Icon: () => <Send size={14} strokeWidth={1.5} /> });
  if (p.discord)
    out.push(
      p.discord.startsWith("gg/")
        ? { key: "dc", label: "Discord", href: `https://discord.${p.discord}`, Icon: DiscordGlyph }
        : { key: "dc", label: p.discord, copy: p.discord, Icon: DiscordGlyph },
    );
  if (p.youtube) out.push({ key: "yt", label: "YouTube", href: `https://youtube.com/@${p.youtube}`, Icon: YoutubeGlyph });
  if (p.tiktok) out.push({ key: "tt", label: `@${p.tiktok}`, href: `https://tiktok.com/@${p.tiktok}`, Icon: TiktokGlyph });
  if (p.website) out.push({ key: "web", label: p.website.replace(/^https:\/\/(www\.)?/, "").replace(/\/$/, ""), href: p.website, Icon: () => <Globe size={14} strokeWidth={1.5} /> });
  return out;
}

export function ProfileLinks({ p }: { p: TraderProfile }) {
  const list = items(p);
  if (list.length === 0) return null;
  const cls = "flex h-8 max-w-56 items-center gap-1.5 rounded-full border border-border px-3 text-xs text-text-2 transition-colors hover:border-text/30 hover:text-text";
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Links">
      {list.map((it) => (
        <li key={it.key}>
          {it.href ? (
            <a href={it.href} target="_blank" rel="noopener noreferrer nofollow" className={cls}>
              <it.Icon />
              <span className="truncate">{it.label}</span>
            </a>
          ) : (
            <button
              type="button"
              className={cls}
              title="Copy the Discord username"
              onClick={() => navigator.clipboard?.writeText(it.copy ?? "").then(() => pushToast({ tone: "good", title: "Discord username copied" }), () => {})}
            >
              <it.Icon />
              <span className="truncate">{it.label}</span>
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The profile editor in a dialog over the page. */
export function EditProfileDialog({ profile, onSaved, onClose }: { profile: TraderProfile; onSaved: (p: TraderProfile) => void; onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", esc);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Edit profile" className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-border bg-surface sm:rounded-2xl">
        <header className="flex items-center justify-between border-b border-border px-5 py-3">
          <h2 className="text-base font-medium text-text">Edit profile</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="flex size-8 items-center justify-center rounded-full text-text-2 hover:bg-surface-2 hover:text-text">
            <Close size={16} strokeWidth={1.5} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <ProfileForm initial={profile} onSaved={onSaved} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
