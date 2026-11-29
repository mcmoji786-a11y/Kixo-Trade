"use client";
/* Kixo AI alerts: while Kixo is open, the next-minutes model (ai/scalp.py) reads every coin
   the user holds on the demo account and the coin whose page is open, every few seconds,
   and says at once when a sharp drop, a rug-like fall or a hot move looks likely. One alert
   of a kind per coin every 2 minutes, so a coin that stays risky does not flood the screen.
   Admin switch "ai_alerts"; each user can turn it off in Settings, Notifications. */
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useFeatures } from "@/lib/features";
import { useSettings } from "@/lib/settings";
import { useDemo } from "@/lib/demo";
import { pct } from "@/lib/ai-risk";
import { pushToast } from "@/lib/toast";
import { tokenHref } from "@/lib/open-token";
import { useTokenBook } from "@/components/trade/use-token-book";
import { scalpRead, useScalp, type Scalp } from "@/lib/agent/scalp";
import { liveMove } from "@/components/token/next-minutes";

/** At most this many held coins are watched at once (each keeps a live trade stream). */
const MAX_HELD = 6;
const QUIET_MS = 120_000;
/** The lines that make an alert. */
const DROP_2M = 0.6;
const HALF_10M = 0.4;

const lastTold = new Map<string, number>();

function tell(key: string, toast: Parameters<typeof pushToast>[0]) {
  if (Date.now() - (lastTold.get(key) ?? 0) < QUIET_MS) return;
  lastTold.set(key, Date.now());
  pushToast(toast);
  if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.visibilityState !== "visible") {
    const n = new Notification(toast.title, { body: toast.body, tag: key });
    n.onclick = () => {
      window.focus();
      if (toast.href) window.location.assign(toast.href);
    };
  }
}

/** What a reading calls for, if anything (the worst first). */
export function alertOf(s: Scalp): { kind: "rug" | "drop" | "hot"; title: string; body: string } | null {
  if (s.down50_10m != null && s.down50_10m >= HALF_10M) return { kind: "rug", title: "rug risk", body: `${pct(s.down50_10m)} chance it falls to half in the next 10 minutes` };
  if (s.down15_2m >= DROP_2M) return { kind: "drop", title: "may drop fast", body: `${pct(s.down15_2m)} chance it falls 15% in the next 2 minutes` };
  if (s.proven && scalpRead(s) === "hot") return { kind: "hot", title: "looks hot", body: `${pct(s.up20_2m)} chance of +20% within 2 minutes` };
  return null;
}

export function AiAlertEngine() {
  const f = useFeatures();
  const { settings } = useSettings();
  const demo = useDemo();
  const path = usePathname();
  if (!f.ai_alerts || !f.ai_risk || settings.notifications.ai_alerts === false) return null;
  const held = demo.mode === "demo" ? (demo.account?.positions ?? []).slice(0, MAX_HELD).map((p) => ({ mint: p.mint, symbol: p.symbol })) : [];
  const open = path?.startsWith("/token/") ? path.split("/")[2] : null;
  const list = [...held];
  if (open && !list.some((c) => c.mint === open)) list.push({ mint: open, symbol: "" });
  return (
    <>
      {list.map((c) => (
        <CoinWatch key={c.mint} mint={c.mint} symbol={c.symbol} held={held.some((h) => h.mint === c.mint)} />
      ))}
    </>
  );
}

function CoinWatch({ mint, symbol, held }: { mint: string; symbol: string; held: boolean }) {
  const book = useTokenBook(mint);
  const launchTs = book.status === "live" ? (book.candles[0]?.t ?? null) : null;
  const s = useScalp(mint, book, launchTs, mint.endsWith("pump") ? "pump.fun" : null, true);
  const seen = useRef(0);
  // The live tape, as each trade arrives: a fast move, the creator or a whale selling.
  useEffect(() => {
    const m = liveMove(book, Date.now() / 1000);
    if (!m) return;
    const name = symbol || `${mint.slice(0, 4)}…`;
    tell(`${mint}:now-${m.key}`, { kind: "ai", tone: m.tone, title: `${name}: ${m.text.charAt(0).toLowerCase()}${m.text.slice(1)}`, body: m.tone === "bad" && held ? "You hold it: check it now" : "Open the coin to see it live", href: tokenHref(mint) });
  }, [book, mint, symbol, held]);
  useEffect(() => {
    if (!s || s.at === seen.current) return;
    seen.current = s.at;
    const a = alertOf(s);
    if (!a) return;
    const name = symbol || `${mint.slice(0, 4)}…`;
    const advice = a.kind === "hot" ? "" : held ? ". You hold it: think about selling or tightening your stop" : "";
    tell(`${mint}:${a.kind}`, { kind: "ai", tone: a.kind === "hot" ? "good" : "bad", title: `Kixo AI: ${name} ${a.title}`, body: `${a.body}${advice}`, href: tokenHref(mint) });
  }, [s, mint, symbol, held]);
  return null;
}
