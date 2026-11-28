"use client";
/* Asked once, after a new user signs in: pick the username and picture traders will see.
   Until then they have the handle Kixo gave them ("calm_gecko_1500") and the art drawn
   from it. Skipping is fine and is remembered on this browser. It waits for the welcome
   tour and any other open dialog, so it never stacks on top of them. Admin switch
   "profile_setup". */
import { useEffect, useRef, useState } from "react";
import { Camera, Check, Loader2, X } from "lucide-react";
import { useAccount } from "@/lib/account";
import { useFeatures } from "@/lib/features";
import { checkHandle, getMe, HANDLE_RE, PROFILE_EVENT, saveMe, type TraderProfile } from "@/lib/social";
import { uploadProfileImage } from "@/lib/profile-media";
import { tourDone } from "@/components/tour/product-tour";
import { TraderAvatar } from "./social-bits";
import { GenBanner } from "./gen-art";
import { AvatarPicker } from "./avatar-picker";

const SEEN = "kixo.profile-setup.v1";

function seen(handle: string) {
  try {
    return localStorage.getItem(`${SEEN}:${handle}`) === "1";
  } catch {
    return true;
  }
}
function markSeen(handle: string) {
  try {
    localStorage.setItem(`${SEEN}:${handle}`, "1");
  } catch {}
}

export function ProfileSetup() {
  const auth = useAccount();
  const f = useFeatures();
  const on = auth.status === "signed-in" && f.social && f.profile_setup;
  const [profile, setProfile] = useState<TraderProfile | null>(null);

  useEffect(() => {
    if (!on) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    getMe()
      .then((m) => {
        if (!alive || !m.auto || !m.profile || seen(m.profile.handle)) return;
        const p = m.profile;
        // Wait until the tour is closed and no other dialog is open.
        const ready = () => {
          if (!alive) return;
          if (tourDone() && !document.querySelector('[role="dialog"]')) setProfile(p);
          else timer = setTimeout(ready, 2000);
        };
        timer = setTimeout(ready, 1500);
      })
      .catch(() => {});
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [on]);

  if (!on || !profile) return null;
  const close = () => {
    markSeen(profile.handle);
    setProfile(null);
  };
  return <SetupDialog profile={profile} onClose={close} />;
}

type Check = { state: "idle" | "checking" | "free" | "taken" | "bad" };

function SetupDialog({ profile, onClose }: { profile: TraderProfile; onClose: () => void }) {
  const [handle, setHandle] = useState("");
  const [name, setName] = useState("");
  const [avatar, setAvatar] = useState(profile.avatar_url ?? "");
  const [check, setCheck] = useState<Check>({ state: "idle" });
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const h = handle.trim().replace(/^@/, "").toLowerCase();
  const shownHandle = h || profile.handle;

  useEffect(() => first.current?.focus(), []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  // Is the handle free? Asked a moment after typing stops.
  useEffect(() => {
    if (!h) return;
    if (!HANDLE_RE.test(h)) {
      const t = setTimeout(() => setCheck({ state: "bad" }), 0);
      return () => clearTimeout(t);
    }
    let alive = true;
    const t = setTimeout(() => {
      setCheck({ state: "checking" });
      checkHandle(h)
        .then((r) => alive && setCheck({ state: !r.valid ? "bad" : r.free ? "free" : "taken" }))
        .catch(() => alive && setCheck({ state: "idle" }));
    }, 350);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [h]);

  const state = h ? check.state : "idle";
  const canSave = !!h && state === "free" && !busy && !uploading;

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setUploading(true);
    setErr(null);
    try {
      setAvatar(await uploadProfileImage("avatar", f));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not upload");
    } finally {
      setUploading(false);
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    setBusy(true);
    setErr(null);
    try {
      await saveMe({
        handle: h,
        display_name: name.trim() || profile.display_name,
        bio: profile.bio,
        public: profile.public,
        avatar_url: avatar,
        banner_url: profile.banner_url ?? "",
        x_handle: profile.x_handle ?? "",
        telegram: profile.telegram ?? "",
        hide_amounts: profile.hide_amounts ?? false,
        discord: profile.discord ?? "",
        youtube: profile.youtube ?? "",
        tiktok: profile.tiktok ?? "",
        website: profile.website ?? "",
      });
      window.dispatchEvent(new Event(PROFILE_EVENT));
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save");
      setBusy(false);
    }
  };

  const hint =
    state === "checking" ? (
      <span className="flex items-center gap-1 text-muted">
        <Loader2 size={12} strokeWidth={1.5} className="animate-spin" /> Checking
      </span>
    ) : state === "free" ? (
      <span className="flex items-center gap-1 text-positive">
        <Check size={12} strokeWidth={2} /> Available
      </span>
    ) : state === "taken" ? (
      <span className="text-negative">Someone already has this name</span>
    ) : state === "bad" ? (
      <span className="text-warning">3 to 20 small letters, numbers or _</span>
    ) : (
      <span className="text-muted">Shown on your profile, trades and calls</span>
    );

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="setup-title"
        onSubmit={save}
        className="relative w-full max-w-md overflow-hidden rounded-t-2xl border border-border bg-surface sm:rounded-2xl"
      >
        {/* The profile as others will see it, changing as you type. */}
        <div className="relative h-28">
          <GenBanner seed={shownHandle} />
          <button type="button" onClick={onClose} aria-label="Close" className="absolute top-3 right-3 flex size-8 items-center justify-center rounded-full bg-black/50 text-text hover:bg-black/70">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>
        <div className="px-6 pb-6">
          <div className="-mt-10">
            <button type="button" onClick={() => file.current?.click()} className="group relative rounded-full ring-4 ring-surface" aria-label="Upload a picture">
              <TraderAvatar handle={shownHandle} src={avatar} size={80} />
              <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/50 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                {uploading ? <Loader2 size={18} strokeWidth={1.5} className="animate-spin text-text" /> : <Camera size={18} strokeWidth={1.5} className="text-text" />}
              </span>
            </button>
            <p className="mt-2 truncate text-base font-medium text-text">{name.trim() || profile.display_name}</p>
            <p className="truncate font-mono text-xs text-text-2">@{shownHandle}</p>
          </div>
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />

          <h2 id="setup-title" className="mt-5 text-lg font-medium text-text">
            Pick your username
          </h2>
          <p className="mt-1 text-sm text-text-2">This is how traders find you, follow you and see your calls. The picture is drawn from your name; tap it to use your own</p>

          <label className="mt-5 flex flex-col gap-1.5 text-xs text-text-2">
            Username
            <span className={`flex h-11 items-center rounded-lg border bg-bg px-3 focus-within:border-emerald/50 ${state === "taken" ? "border-negative/60" : "border-border"}`}>
              <span className="text-muted">@</span>
              <input
                ref={first}
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                maxLength={21}
                placeholder="yourname"
                autoComplete="off"
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none"
              />
            </span>
            <span className="h-4 text-xs">{hint}</span>
          </label>
          <label className="mt-2 flex flex-col gap-1.5 text-xs text-text-2">
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder={profile.display_name} className="h-11 rounded-lg border border-border bg-bg px-3 text-sm text-text outline-none focus:border-emerald/50" />
          </label>
          <div className="mt-4">
            <AvatarPicker handle={shownHandle} value={avatar.startsWith("http") ? "upload" : avatar} onChange={setAvatar} />
          </div>
          {err && <p className="mt-3 text-sm text-negative">{err}</p>}

          <div className="mt-6 flex items-center gap-3">
            <button type="submit" disabled={!canSave} className="h-11 flex-1 rounded-lg bg-text text-sm font-medium text-bg transition-opacity disabled:opacity-40">
              {busy ? "Saving" : "Save"}
            </button>
            <button type="button" onClick={onClose} className="h-11 px-4 text-sm text-text-2 hover:text-text">
              Keep @{profile.handle.length > 14 ? `${profile.handle.slice(0, 13)}…` : profile.handle}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
