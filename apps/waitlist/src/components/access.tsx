"use client";
/* The hero's live part. Signed out: Continue with Google, or an email code, which makes the
   person's Kixo account (the same one the app signs in to after launch). Signed in: their
   early-access pass with their place, offer, invites and invite link. */

import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { callbackUrl, rememberRef, savedRef, setRef, supabase } from "@/lib/supabase";
import { AI_FREE, BASE_FEE_PCT, feeAfter, nextStep, offerFor, OFFERS } from "@/lib/offers";
import { Socials } from "./socials";
import { PassCoins } from "./live";
import { PASS_EVENT } from "./pass-button";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "";
const TURNSTILE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";

type Claim = "ok" | "none" | "unknown" | "self" | "closed";
type Friend = { name: string; at: string | null };
type Status = { friends: Friend[]; invitedBy: string | null; canName: boolean; claim: Claim; code: string; handle: string | null; rank: number; position: number; total: number; referrals: number; joinedAt: string; name: string | null; avatar: string | null; email: string | null };

/* ---------------- Turnstile (only when the site key is set) ---------------- */

type Api = { render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id: string) => void };
declare global {
  interface Window {
    turnstile?: Api;
  }
}
function loadTurnstile(): Promise<Api | null> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  return new Promise((res) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => res(window.turnstile ?? null);
    s.onerror = () => res(null);
    document.head.appendChild(s);
  });
}

/* ---------------- Session and status ---------------- */

function useSession() {
  const [state, setState] = useState<{ ready: boolean; session: Session | null }>({ ready: false, session: null });
  useEffect(() => {
    rememberRef();
    const sb = supabase();
    if (!sb) {
      setState({ ready: true, session: null });
      return;
    }
    sb.auth.getSession().then(({ data }) => setState({ ready: true, session: data.session }));
    const { data } = sb.auth.onAuthStateChange((_e, session) => setState({ ready: true, session }));
    return () => data.subscription.unsubscribe();
  }, []);
  return state;
}

/** The signed-in account's pass. Kept per account, not per token: Supabase renews the
 *  token every hour, and a failed refresh (network, server busy) keeps the last pass on
 *  screen instead of blanking the panel. Retries soon after a failure. */
function useStatus(session: Session | null) {
  const user = session?.user?.id ?? "";
  const tokenRef = useRef("");
  tokenRef.current = session?.access_token ?? "";
  const [s, setS] = useState<{ user: string; status: Status | null; error: string | null }>({ user: "", status: null, error: null });
  const load = useCallback(async () => {
    const token = tokenRef.current;
    if (!token || !user) return;
    const { ref, source } = savedRef();
    try {
      const res = await fetch("/api/me", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ ref, source }) });
      const v = (await res.json()) as Status & { error?: string };
      if (res.ok) {
        // An invite is sent once: whatever came of it, it is not sent again.
        if (v.claim !== "none") setRef("");
        setS({ user, status: v, error: null });
      } else {
        setS((p) => ({ user, status: p.user === user ? p.status : null, error: v.error ?? "Could not load your pass" }));
      }
    } catch {
      setS((p) => ({ user, status: p.user === user ? p.status : null, error: "Could not load your pass, check your connection" }));
    }
  }, [user]);
  useEffect(() => {
    if (!user) return;
    void load();
    // Invites land while the page is open: the count follows every minute.
    const id = setInterval(load, 60_000);
    // Back on the tab or back online: refresh at once.
    const wake = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [user, load]);
  // A failure with no pass yet: try again shortly.
  useEffect(() => {
    if (!s.error || s.status) return;
    const id = setTimeout(load, 5_000);
    return () => clearTimeout(id);
  }, [s.error, s.status, load]);
  const view = s.user === user ? s : { user, status: null, error: null };
  return { status: view.status, error: view.error, reload: load };
}

/* ---------------- The hero block ---------------- */

export function Access() {
  const { ready, session } = useSession();
  const { status, error, reload } = useStatus(session);
  const signedIn = !!session;
  const [popup, setPopup] = useState(false);

  // The page knows whether someone is signed in (the phone pass button hides then).
  useEffect(() => {
    if (ready) document.documentElement.dataset.signedIn = signedIn ? "1" : "0";
  }, [ready, signedIn]);

  // "Get your pass" anywhere: the sign-in popup, or the pass when already signed in.
  useEffect(() => {
    const open = () => {
      if (signedIn) document.getElementById("pass")?.scrollIntoView({ behavior: "smooth", block: "center" });
      else setPopup(true);
    };
    window.addEventListener(PASS_EVENT, open);
    return () => window.removeEventListener(PASS_EVENT, open);
  }, [signedIn]);

  // Signed in from the popup (email code): close it and show the pass.
  useEffect(() => {
    if (!signedIn || !popup) return;
    setPopup(false);
    setTimeout(() => document.querySelector(".access-act")?.scrollIntoView({ behavior: "smooth", block: "start" }), 300);
  }, [signedIn, popup]);

  // Esc closes the popup.
  useEffect(() => {
    if (!popup) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setPopup(false);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [popup]);

  return (
    <div className="access">
      {popup && !signedIn && (
        <div className="signin-pop" role="dialog" aria-modal="true" aria-label="Get your early-access pass" onClick={() => setPopup(false)}>
          <div className="signin-box" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="pop-close" onClick={() => setPopup(false)} aria-label="Close">
              ×
            </button>
            <SignIn />
          </div>
        </div>
      )}
      <div className="access-act" id="join">
        {!ready ? (
          <div className="panel panel-wait" aria-busy="true" />
        ) : !signedIn ? (
          <SignIn />
        ) : status ? (
          <Invite s={status} token={session.access_token} onChange={reload} />
        ) : (
          <div className="panel">
            <p className="panel-title">{error ? "Your pass did not load" : "Getting your pass"}</p>
            {error && <p className="note bad">{error}</p>}
          </div>
        )}
      </div>
      <div
        className="access-pass"
        id="pass"
        onPointerMove={(e) => {
          // The pass leans toward the pointer, like a card turned in the hand.
          const r = e.currentTarget.getBoundingClientRect();
          const x = (e.clientX - r.left) / r.width - 0.5;
          const y = (e.clientY - r.top) / r.height - 0.5;
          e.currentTarget.style.setProperty("--ry", `${(x * 14).toFixed(2)}deg`);
          e.currentTarget.style.setProperty("--rx", `${(-y * 10).toFixed(2)}deg`);
          e.currentTarget.style.setProperty("--mx", `${((x + 0.5) * 100).toFixed(1)}%`);
        }}
        onPointerLeave={(e) => {
          e.currentTarget.style.setProperty("--ry", "0deg");
          e.currentTarget.style.setProperty("--rx", "0deg");
        }}
      >
        <PassCoins />
        <Pass s={status} />
      </div>
    </div>
  );
}

/* ---------------- Sign in ---------------- */

function SignIn() {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"start" | "code">("start");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ bad: boolean; text: string } | null>(() =>
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("signin") === "failed" ? { bad: true, text: "Sign-in did not finish. Try again" } : null,
  );
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const token = useRef("");

  useEffect(() => {
    if (!TURNSTILE_KEY || step !== "start") return;
    let gone = false;
    loadTurnstile().then((api) => {
      if (gone || !api || !box.current || widget.current) return;
      widget.current = api.render(box.current, { sitekey: TURNSTILE_KEY, theme: "dark", size: "flexible", callback: (t: string) => (token.current = t) });
    });
    return () => {
      gone = true;
    };
  }, [step]);

  const google = async () => {
    const sb = supabase();
    if (!sb) return setMsg({ bad: true, text: "Sign-in is not set up yet" });
    setBusy(true);
    const { error } = await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: callbackUrl() } });
    if (error) {
      setBusy(false);
      setMsg({ bad: true, text: error.message });
    }
  };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const sb = supabase();
    const to = email.trim().toLowerCase();
    if (!sb) return setMsg({ bad: true, text: "Sign-in is not set up yet" });
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(to)) return setMsg({ bad: true, text: "Enter a valid email address" });
    if (TURNSTILE_KEY && !token.current) return setMsg({ bad: true, text: "Complete the check first" });
    setBusy(true);
    const { error } = await sb.auth.signInWithOtp({ email: to, options: { shouldCreateUser: true, emailRedirectTo: callbackUrl(), ...(token.current ? { captchaToken: token.current } : {}) } });
    setBusy(false);
    if (error) {
      setMsg({ bad: true, text: /rate|seconds/i.test(error.message) ? "Too many tries, wait a minute and send again" : error.message });
      if (widget.current && window.turnstile) window.turnstile.reset(widget.current);
      token.current = "";
      return;
    }
    setStep("code");
    setMsg({ bad: false, text: `We sent a code to ${to}. It can take a minute; check spam too` });
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    const sb = supabase();
    if (!sb) return;
    setBusy(true);
    const { error } = await sb.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.trim(), type: "email" });
    setBusy(false);
    if (error) setMsg({ bad: true, text: "That code did not work. Check it, or send a new one" });
  };

  return (
    <div className="panel">
      <p className="panel-title">Claim your early-access pass</p>
      <p className="panel-sub">Your Kixo account opens now. On launch day, sign in the same way and everything is waiting</p>
      {step === "start" ? (
        <>
          <InvitedBy />
          <button type="button" className="btn-google" onClick={google} disabled={busy}>
            <GoogleMark />
            Continue with Google
          </button>
          <div className="or">
            <span>or with email</span>
          </div>
          <form className="email-row" onSubmit={send}>
            <input type="email" inputMode="email" autoComplete="email" placeholder="you@email.com" aria-label="Email address" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button type="submit" className="btn-ghost" disabled={busy}>
              Send code
            </button>
          </form>
          {TURNSTILE_KEY && <div ref={box} className="turnstile" />}
        </>
      ) : (
        <form className="email-row" onSubmit={verify}>
          <input inputMode="numeric" autoComplete="one-time-code" placeholder="Code from the email" aria-label="Code from the email" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 10))} autoFocus />
          <button type="submit" className="btn-primary" disabled={busy || code.length < 6}>
            Verify
          </button>
        </form>
      )}
      {msg && <p className={`note ${msg.bad ? "bad" : ""}`}>{msg.text}</p>}
      {step === "code" && (
        <button type="button" className="link" onClick={() => (setStep("start"), setCode(""), setMsg(null))}>
          Use another email
        </button>
      )}
    </div>
  );
}

/** Who sent them: filled from their invite link, or typed in from a video they saw (a
 *  code, or the @name shown in it). Kept until the account is made, then sent once. */
function InvitedBy() {
  const [v, setV] = useState(() => savedRef().ref ?? "");
  const [fromLink] = useState(() => !!savedRef().ref);
  return (
    <label className="invited">
      <span>{fromLink ? "Invited by" : "Invited by someone? Optional"}</span>
      <input
        value={v}
        onChange={(e) => {
          const next = e.target.value.toLowerCase().replace(/[^a-z0-9_@]/g, "").slice(0, 21);
          setV(next);
          setRef(next);
        }}
        placeholder="Their code or @name"
        autoComplete="off"
        aria-label="Invite code or name"
      />
    </label>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

/* ---------------- Signed in: invite tools ---------------- */

export function Invite({ s, token, onChange }: { s: Status; token?: string; onChange?: () => void }) {
  const [copied, setCopied] = useState(false);
  const [meme, setMeme] = useState(false);
  const [tab, setTab] = useState<Tab>("friends");
  const link = `${SITE || window.location.origin}/?ref=${s.handle ?? s.code}`;
  const next = nextStep(s.referrals, s.rank);
  const pitch = `I'm #${s.position.toLocaleString("en-US")} on the Kixo waitlist: the AI that trades Solana memecoins for you. Early list gets the AI agent free for a year`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };
  const share = [
    { name: "X", href: `https://x.com/intent/post?text=${encodeURIComponent(pitch)}&url=${encodeURIComponent(link)}` },
    { name: "Telegram", href: `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(pitch)}` },
    { name: "WhatsApp", href: `https://wa.me/?text=${encodeURIComponent(`${pitch} ${link}`)}` },
  ];
  const signOut = async () => {
    await supabase()?.auth.signOut();
  };
  const tabs: { key: Tab; label: string }[] = [
    { key: "friends", label: `Friends · ${s.referrals.toLocaleString("en-US")}` },
    { key: "name", label: "Your name" },
    ...(s.invitedBy || s.canName ? [{ key: "invited" as Tab, label: "Invited by" }] : []),
  ];
  return (
    <div className="panel compact">
      <div className="panel-top">
        <p className="panel-title">You&apos;re in{s.name ? `, ${s.name.split(" ")[0]}` : ""}</p>
        <button type="button" className="link small" onClick={signOut} title={`Signed in as ${s.email ?? "your account"}`}>
          Sign out
        </button>
      </div>

      <div className="progress slim">
        <div className="progress-head">
          <span>{next ? `Next: ${next.offer.name}, ${next.offer.off}% off` : "Top offer reached"}</span>
          <span className="muted">{next ? `${next.invites} more friend${next.invites === 1 ? "" : "s"}` : offerFor(s.referrals, s.rank).name}</span>
        </div>
        <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={next ? s.referrals + next.invites : 1} aria-valuenow={next ? s.referrals : 1}>
          <i style={{ width: `${next ? Math.min(100, (s.referrals / (s.referrals + next.invites)) * 100) : 100}%` }} />
        </div>
      </div>

      <div className="link-row">
        <input id="invite-link" aria-label="Your invite link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="btn-primary" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <div className="share">
        {share.map((x) => (
          <a key={x.name} href={x.href} target="_blank" rel="noopener noreferrer" className="btn-ghost">
            {x.name}
          </a>
        ))}
        <button type="button" className={`btn-ghost ${meme ? "on" : ""}`} aria-pressed={meme} onClick={() => setMeme((m) => !m)}>
          Meme
        </button>
      </div>
      {meme && <MemeShare refName={s.handle ?? s.code} link={link} />}

      <div className="mini-tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "friends" && <Friends s={s} />}
      {tab === "name" && <HandleField handle={s.handle} token={token} onSaved={onChange} />}
      {tab === "invited" &&
        (s.invitedBy ? (
          <p className="note">
            Invited by <b className="accent">{s.invitedBy}</b>
          </p>
        ) : (
          <NameInviter last={s.claim} onDone={onChange} />
        ))}

      <div className="follow">
        <span>Follow Kixo for the launch</span>
        <Socials icons />
      </div>
    </div>
  );
}

type Tab = "friends" | "name" | "invited";

/** The share meme with the person's name and link: preview, share (with the caption,
 *  which is also copied for apps that drop shared text) and download. */
function MemeShare({ refName, link }: { refName: string; link: string }) {
  const [v, setV] = useState<1 | 2 | 3>(1);
  const src = `/api/meme?ref=${encodeURIComponent(refName)}&v=${v}`;
  const [note, setNote] = useState<string | null>(null);
  const caption = `I just joined the Kixo team: the AI that trades Solana memecoins for you. Join the waitlist with my link and get the AI agent free for a year: ${link}`;
  const file = async () => {
    const blob = await (await fetch(src)).blob();
    return new File([blob], `kixo-${refName}.png`, { type: "image/png" });
  };
  const share = async () => {
    try {
      await navigator.clipboard.writeText(caption);
    } catch {}
    try {
      const f = await file();
      if (navigator.canShare?.({ files: [f] })) {
        await navigator.share({ files: [f], text: caption });
        return;
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(f);
      a.download = f.name;
      a.click();
      setNote("Meme saved and caption copied: post it with the caption");
    } catch {
      setNote("Could not share here. Use Download and post it yourself");
    }
  };
  return (
    <div className="meme">
      <a href={src} target="_blank" rel="noopener" className="meme-thumb" aria-label="Open your meme">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="Your Kixo meme with your name and link" loading="lazy" />
      </a>
      <div className="meme-side">
        <div className="meme-head">
          <p className="panel-title">Your meme</p>
          <div className="meme-pick" role="group" aria-label="Choose a meme">
            {([1, 2, 3] as const).map((n) => (
              <button key={n} type="button" aria-pressed={v === n} onClick={() => setV(n)}>
                {n}
              </button>
            ))}
          </div>
        </div>
        <p className="note">Your name and link are on it. Share it anywhere; the caption with your link is copied for you</p>
        <div className="share">
          <button type="button" className="btn-primary" onClick={share}>
            Share meme
          </button>
          <a href={src} download={`kixo-${refName}.png`} className="btn-ghost">
            Download
          </a>
        </div>
        {note && <p className="note">{note}</p>}
      </div>
    </div>
  );
}

function ago(iso: string | null) {
  if (!iso) return "";
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/** The friends who joined with this person's link, and a note the moment a new one lands
 *  while the page is open. */
function Friends({ s }: { s: Status }) {
  const [seen, setSeen] = useState(s.referrals);
  const [fresh, setFresh] = useState<string | null>(null);
  if (s.referrals !== seen) {
    if (s.referrals > seen && s.friends[0]) setFresh(`${s.friends[0].name} just joined with your link`);
    setSeen(s.referrals);
  }
  useEffect(() => {
    if (!fresh) return;
    const id = setTimeout(() => setFresh(null), 6000);
    return () => clearTimeout(id);
  }, [fresh]);
  return (
    <div className="friends">
      {fresh && (
        <p className="friend-toast" role="status">
          <span className="live" aria-hidden="true" /> {fresh}
        </p>
      )}
      {s.friends.length === 0 ? (
        <p className="note">Nobody yet. Each friend who joins with your link shows here, and you get an email</p>
      ) : (
        <ol>
          {s.friends.slice(0, 3).map((f, i) => (
            <li key={`${f.name}-${f.at}-${i}`}>
              <span className="friend-dot" aria-hidden="true">
                {f.name.replace("@", "").slice(0, 1).toUpperCase()}
              </span>
              <span>{f.name}</span>
              <span className="muted">{ago(f.at)}</span>
            </li>
          ))}
          {s.friends.length > 3 && <li className="muted">and {s.friends.length - 3} more</li>}
        </ol>
      )}
    </div>
  );
}

/** After sign-in, for someone who came on their own: name who sent them (code or @name),
 *  within a day of opening the account. */
function NameInviter({ last, onDone }: { last: Claim; onDone?: () => void }) {
  const [v, setV] = useState("");
  const [sent, setSent] = useState(false);
  const why: Partial<Record<Claim, string>> = { unknown: "No one has that code or name. Check it and try again", self: "That is your own code", closed: "An invite can only be added in the first day" };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!v.trim()) return;
    setRef(v);
    setSent(true);
    onDone?.();
  };
  return (
    <form className="handle" onSubmit={submit}>
      <label className="field-label" htmlFor="inviter">
        Invited by someone? Enter their code or @name
      </label>
      <div className="link-row">
        <input id="inviter" value={v} onChange={(e) => (setV(e.target.value.toLowerCase().replace(/[^a-z0-9_@]/g, "").slice(0, 21)), setSent(false))} placeholder="k7pxq2m or @name" autoComplete="off" />
        <button type="submit" className="btn-ghost" disabled={!v.trim()}>
          Add
        </button>
      </div>
      {sent && why[last] && <p className="note bad">{why[last]}</p>}
    </form>
  );
}

/** The public Kixo name: on the leaderboard, in the meme, and the trader name in the app. */
function HandleField({ handle, token, onSaved }: { handle: string | null; token?: string; onSaved?: () => void }) {
  const [v, setV] = useState(handle ?? "");
  const [msg, setMsg] = useState<{ bad: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const h = v.trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(h)) return setMsg({ bad: true, text: "3 to 20 letters, numbers or _" });
    setBusy(true);
    try {
      const res = await fetch("/api/handle", { method: "POST", headers: { authorization: `Bearer ${token ?? ""}`, "content-type": "application/json" }, body: JSON.stringify({ handle: h }) });
      const r = (await res.json()) as { error?: string };
      setMsg(res.ok ? { bad: false, text: "Saved" } : { bad: true, text: r.error ?? "Not saved" });
      if (res.ok) onSaved?.();
    } catch {
      setMsg({ bad: true, text: "Not saved, check your connection" });
    }
    setBusy(false);
  };
  return (
    <form className="handle" onSubmit={save}>
      <label className="field-label" htmlFor="handle">
        Your Kixo name: your invite link ends with it
      </label>
      <div className="link-row">
        <span className="at">@</span>
        <input id="handle" value={v} onChange={(e) => setV(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 20))} placeholder="yourname" autoComplete="off" />
        <button type="submit" className="btn-ghost" disabled={busy || v === (handle ?? "")}>
          Save
        </button>
      </div>
      {msg && <p className={`note ${msg.bad ? "bad" : ""}`}>{msg.text}</p>}
    </form>
  );
}

/* ---------------- The pass ---------------- */

/** A black card with the holder's place and offer. Before sign-in it is unclaimed. */
export function Pass({ s }: { s: Status | null }) {
  const offer = s ? offerFor(s.referrals, s.rank) : null;
  const tierIndex = offer ? OFFERS.findIndex((o) => o.key === offer.key) : -1;
  return (
    <figure className={`pass ${s ? "claimed" : ""}`} aria-label={s ? `Your pass: number ${s.position}` : "Early-access pass, unclaimed"}>
      <div className="pass-top">
        <span className="pass-brand">
          <img src="/kixo-wordmark-on-dark.svg" alt="Kixo" width={72} height={28} />
        </span>
        <span className="pass-kind">Early access</span>
      </div>

      <div className="pass-number">
        <span className="pass-label">{s ? "Your place" : "Your place on the list"}</span>
        <span className="pass-n">
          <i>#</i>
          {s ? s.position.toLocaleString("en-US") : <span className="blank">0000</span>}
        </span>
        <span className="pass-of">{s ? `of ${s.total.toLocaleString("en-US")} · joined ${s.rank.toLocaleString("en-US")}${ordinal(s.rank)}` : "Claimed when you sign in"}</span>
      </div>

      <ol className="pass-tiers" aria-label="Offers">
        {OFFERS.map((o, i) => (
          <li key={o.key} className={i <= tierIndex ? "on" : ""}>
            <span>{o.name}</span>
            <b>{o.off}% off</b>
          </li>
        ))}
      </ol>

      <div className="pass-foot">
        <div>
          <span className="pass-label">Holder</span>
          <span className="pass-holder">{s ? (s.name ?? maskEmail(s.email)) : "Unclaimed"}</span>
        </div>
        <div className="right">
          <span className="pass-label">Included</span>
          <span className="pass-holder">{offer ? `AI agent 1 yr · fee ${feeAfter(offer)}%` : `AI agent 1 yr · fee from ${BASE_FEE_PCT}%`}</span>
        </div>
      </div>
      <figcaption className="sr-only">{AI_FREE.title}</figcaption>
    </figure>
  );
}

function ordinal(n: number) {
  const t = n % 100;
  if (t >= 11 && t <= 13) return "th";
  return ["th", "st", "nd", "rd"][n % 10] ?? "th";
}

function maskEmail(e: string | null) {
  if (!e) return "Kixo member";
  const [u, d] = e.split("@");
  return `${u.slice(0, 2)}${"•".repeat(Math.max(1, Math.min(6, u.length - 2)))}@${d}`;
}
