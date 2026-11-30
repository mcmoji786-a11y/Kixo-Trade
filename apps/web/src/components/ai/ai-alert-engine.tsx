"use client";
/* Kixo AI alerts: while Kixo is open, the next-minutes model (ai/scalp.py) reads every coin
   the user holds on the demo account and the coin whose page is open, every few seconds,
   and says at once when a sharp drop, a rug-like fall or a hot move looks likely. One alert
   of a kind per coin every 2 minutes, so a coin that stays risky does not flood the screen.
   The coin whose page is open also gets emergency alerts from its live trades (the creator
   or a whale selling or buying, a fast fall or rise in 10 seconds), at most one of a kind
   every 30 seconds, with one-click Buy and Sell on demo (real money only opens the coin).
   Admin switch "ai_alerts"; each user can turn it off in Settings, Notifications. */
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useFeatures } from "@/lib/features";
import { useSettings } from "@/lib/settings";
import { useDemo } from "@/lib/demo";
import { pct } from "@/lib/ai-risk";
import { pushToast } from "@/lib/toast";
import { tokenHref } from "@/lib/open-token";
import { scalpRead, type Scalp } from "@/lib/agent/scalp";
import { liveMove, useNextMinutes } from "@/components/token/next-minutes";
import { useRadarFeed } from "@/components/radar/use-radar-feed";
import { useVenue } from "@/lib/execute";
import { money, quickTrade } from "@/lib/quick-trade";

/** At most this many held coins are watched at once (each keeps a live trade stream). */
const MAX_HELD = 6;
const QUIET_MS = 120_000;
/** Emergency alerts from the open coin's live trades repeat sooner. */
const LIVE_QUIET_MS = 30_000;
/** The lines that make an alert. */
const DROP_2M = 0.6;
const HALF_10M = 0.4;

const lastTold = new Map<string, number>();

function tell(key: string, toast: Parameters<typeof pushToast>[0], quiet = QUIET_MS) {
  if (Date.now() - (lastTold.get(key) ?? 0) < quiet) return;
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
        <CoinWatch key={c.mint} mint={c.mint} symbol={c.symbol} held={held.some((h) => h.mint === c.mint)} open={c.mint === open} />
      ))}
    </>
  );
}

function CoinWatch({ mint, symbol, held, open }: { mint: string; symbol: string; held: boolean; open: boolean }) {
  const { book, s } = useNextMinutes(mint, null);
  const seen = useRef(0);
  const { venue } = useVenue();
  const { settings } = useSettings();
  const feed = useRadarFeed();
  const solUsd = feed.solUsd;
  const known = feed.markets[mint]?.symbol ?? feed.tokens.find((t) => t.mint === mint)?.symbol;
  const demo = useDemo();
  const position = demo.mode === "demo" ? demo.account?.positions.find((p) => p.mint === mint) : undefined;
  const buyUsd = settings.demo.buy_presets_usd[0] ?? 50;
  // The live tape, as each trade arrives: the creator or a whale selling or buying, a
  // fast fall or rise. For the open coin, an emergency alert with one-click trades (demo).
  useEffect(() => {
    const m = liveMove(book, Date.now() / 1000);
    if (!m || (!open && !held)) return;
    const name = symbol || known || position?.symbol || `${mint.slice(0, 4)}…`;
    const trade = (side: "buy" | "sell", value: number) => () => {
      if (venue === "demo") void quickTrade({ venue, mint, symbol: name, side, value, solUsd, openedAt: position?.opened_at ?? null });
    };
    const actions =
      open && venue === "demo"
        ? [
            { label: `Buy ${money(buyUsd)}`, tone: "good" as const, onClick: trade("buy", buyUsd) },
            ...(position
              ? [
                  { label: "Sell 50%", tone: "bad" as const, onClick: trade("sell", 50) },
                  { label: "Sell all", tone: "bad" as const, onClick: trade("sell", 100) },
                ]
              : []),
          ]
        : undefined;
    const body = m.tone === "bad" ? (position ? "You hold it: sell now or keep watching" : "Careful buying now") : position ? "You hold it" : "Momentum: a quick scalp at small size, not a hold";
    tell(`${mint}:now-${m.key}`, { kind: "ai", tone: m.tone, title: `${name}: ${m.text.charAt(0).toLowerCase()}${m.text.slice(1)}`, body, href: tokenHref(mint), actions }, open ? LIVE_QUIET_MS : QUIET_MS);
  }, [book, mint, symbol, known, held, open, venue, buyUsd, solUsd, position]);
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
