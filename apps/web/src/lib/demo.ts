"use client";

import { useEffect, useSyncExternalStore } from "react";
import { GATEWAY_HTTP } from "./gateway";
import { accessToken, currentUserId, useAccount } from "./account";
import { featuresNow, useFeatures } from "./features";
import { pushToast } from "./toast";
import type { DemoRule } from "./growth";
import { getSettings } from "./settings";

/* Demo or real. In demo the whole app (trade panel, portfolio, P&L, sniper) runs on a
   virtual $10,000 account that the gateway fills at live market prices. In real it shows
   the connected wallet. The choice is kept per browser. */

export type Mode = "demo" | "real";

export type DemoPosition = {
  mint: string;
  symbol: string;
  tokens: number;
  cost_usd: number;
  price_usd: number | null;
  /** What selling it all now would bring, after the fee and price impact: the P&L shown
   *  everywhere comes from this, so a sale brings no surprise. */
  value_usd: number | null;
  /** Tokens x the live market price, before selling costs (reference only). */
  market_value_usd?: number | null;
  /** What selling everything now would bring, after price impact and fees. */
  exit_usd: number | null;
  /** The live market price the figures were computed at. */
  market_usd: number | null;
  opened_at: string;
};
export type DemoAccount = { cash_usd: number; start_usd: number; round: number; positions: DemoPosition[]; equity_usd: number };
export type DemoFill = {
  side: "buy" | "sell";
  tokens: number;
  usd: number;
  sol: number;
  price_usd: number;
  market_usd: number;
  fee_usd: number;
  impact_pct: number;
};
export type DemoTrade = {
  id: number;
  mint: string;
  symbol: string;
  side: "buy" | "sell";
  tokens: number;
  usd: number;
  sol: number;
  price_usd: number;
  fee_usd: number;
  impact_pct: number;
  source: "manual" | "sniper" | "tp" | "sl" | "limit_buy" | "limit_sell" | "trail" | "quick" | "grid" | "copy" | "rug_exit";
  realized_usd: number | null;
  round: number;
  ts: string;
};

/** `owner` is the user the demo data belongs to: it is never shown to anyone else. */
type State = { mode: Mode; owner: string | null; account: DemoAccount | null; trades: DemoTrade[] | null; rules: DemoRule[]; error: string | null };
const KEY = "mx.mode";
let state: State = { mode: "demo", owner: null, account: null, trades: null, rules: [], error: null };
let loaded = false;
const listeners = new Set<() => void>();
const set = (s: Partial<State>) => {
  state = { ...state, ...s };
  listeners.forEach((l) => l());
};
const SERVER: State = { mode: "demo", owner: null, account: null, trades: null, rules: [], error: null };

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const m = localStorage.getItem(KEY);
    if (m === "demo" || m === "real") state = { ...state, mode: m };
  } catch {}
}

export function setMode(mode: Mode) {
  try {
    localStorage.setItem(KEY, mode);
  } catch {}
  set({ mode });
  if (mode === "demo") refreshDemo();
}

export function useMode(): Mode {
  const on = useFeatures().demo;
  const m = useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => (load(), state.mode),
    () => SERVER.mode,
  );
  return on ? m : "real";
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const token = accessToken();
  if (!token) throw new Error("Sign in to use the demo account");
  const res = await fetch(`${GATEWAY_HTTP}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(text || `Request failed (${res.status})`);
  return JSON.parse(text) as T;
}

let inflight: Promise<void> | null = null;
let lastFull = 0;
/** What changes when anything fills: cash and every position's size. */
const fingerprint = (a: DemoAccount | null) => (a ? `${a.cash_usd}|${a.positions.map((p) => `${p.mint}:${p.tokens}`).join(",")}` : "");

/** Loads the demo account. `full`: also the trade history and orders. The 3-second poll
 *  passes false: it reads the balance every time, and the history and orders only when the
 *  balance or a position changed (an order, the sniper or Rug exit filled) or every 15 s,
 *  so a busy page does not reload 1,000 trades every 3 seconds. */
export function refreshDemo(full = true) {
  if (inflight) return inflight;
  const uid = currentUserId();
  if (!uid) return Promise.resolve();
  // Another account signed in: drop the previous one's data before loading.
  if (state.owner !== uid) set({ owner: uid, account: null, trades: null, rules: [], error: null });
  inflight = (async () => {
    try {
      const account = await call<DemoAccount>("/demo/account");
      const changed = fingerprint(account) !== fingerprint(state.account);
      const need = full || changed || state.trades == null || Date.now() - lastFull > 15_000;
      const [trades, rules] = need
        ? await Promise.all([call<DemoTrade[]>("/demo/trades?limit=1000"), call<DemoRule[]>("/demo/orders").catch(() => state.rules)])
        : [state.trades ?? [], state.rules];
      if (need) lastFull = Date.now();
      // The user may have signed out or switched while this was loading.
      if (currentUserId() !== uid) return;
      announceFills(state.rules, rules);
      announceRugExits(state.trades, trades);
      set({ account, trades, rules, error: null });
    } catch (e) {
      if (currentUserId() !== uid) return;
      set({ error: e instanceof Error ? e.message : "Demo account unavailable" });
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

const FILLED: Record<DemoRule["kind"], string> = { tp: "Take profit hit", limit_sell: "Limit sell filled", sl: "Stop loss hit", trail: "Trailing stop hit", limit_buy: "Limit buy filled" };

/** A toast for each demo order that filled since the last refresh. */
function announceFills(before: DemoRule[], after: DemoRule[]) {
  const wasOpen = new Set(before.filter((r) => r.status === "open").map((r) => r.id));
  for (const r of after) {
    if (r.status !== "filled" || !wasOpen.has(r.id)) continue;
    pushToast({
      kind: "exit",
      tone: r.kind === "sl" ? "bad" : "good",
      title: `${FILLED[r.kind] ?? "Order filled"} on ${r.symbol || "your coin"} · demo`,
      body: r.note ?? undefined,
      href: `/token/${r.mint}`,
    });
  }
}

/** A toast for each position that Rug exit (gateway rug_exit.rs) sold since the last refresh. */
function announceRugExits(before: DemoTrade[] | null, after: DemoTrade[]) {
  if (!before) return;
  const seen = new Set(before.map((t) => t.id));
  for (const t of after) {
    if (t.source !== "rug_exit" || seen.has(t.id)) continue;
    const r = t.realized_usd == null ? null : Number(t.realized_usd);
    const pnl = r == null ? "" : `, P&L ${r >= 0 ? "+" : "−"}$${Math.abs(r).toFixed(2)}`;
    pushToast({ kind: "exit", tone: "bad", title: `Rug exit sold ${t.symbol || "your coin"} · demo`, body: `Sold for $${Number(t.usd).toFixed(2)}${pnl}`, href: `/token/${t.mint}` });
  }
}

/** The demo account, refreshed every 3 seconds while in demo mode, signed in and the tab is
 *  visible, so balances and P&L move like a real account. */
export function useDemo() {
  const s = useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => (load(), state),
    () => SERVER,
  );
  const account = useAccount();
  const on = useFeatures().demo;
  const signedIn = account.status === "signed-in";
  const uid = signedIn ? (account.me?.id ?? currentUserId()) : null;
  const mode: Mode = on ? s.mode : "real";
  useEffect(() => {
    if (mode !== "demo" || !signedIn) return;
    refreshDemo();
    const t = setInterval(() => document.visibilityState === "visible" && refreshDemo(false), 3_000);
    const back = () => document.visibilityState === "visible" && refreshDemo();
    document.addEventListener("visibilitychange", back);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", back);
    };
  }, [mode, signedIn, uid]);
  // Demo data exists only behind a sign-in, and only for its own user.
  const mine = uid !== null && s.owner === uid;
  return { ...s, account: mine ? s.account : null, trades: mine ? s.trades : null, rules: mine ? s.rules : [], error: mine ? s.error : null, mode, enabled: on };
}

export type OrderInput = {
  mint: string;
  side: "buy" | "sell";
  usd?: number;
  fraction?: number;
  source?: TradeSource;
  /** The fee preset's own priority fee and tip in SOL (left out for Auto). */
  priority_sol?: number;
  tip_sol?: number;
  /** Slippage, checked against `expect`: the previewed tokens (buy) or USD (sell). */
  slippage_bps?: number;
  expect?: number;
  /** Buy only: add Kixo Insurance (lib/shield.ts), its premium paid from the balance. */
  shield?: boolean;
  /** Buy only: insure when Kixo AI offers it, buy anyway when not (Auto-insure). */
  shield_auto?: boolean;
};

/** Order fields for a fee preset, as a real trade would pay them. */
export function presetOrder(p: { auto: boolean; priority_sol: number; tip_sol: number; slippage_bps: number }): Pick<OrderInput, "priority_sol" | "tip_sol" | "slippage_bps"> {
  return p.auto ? { slippage_bps: p.slippage_bps } : { priority_sol: p.priority_sol, tip_sol: p.tip_sol, slippage_bps: p.slippage_bps };
}

/** Who placed a demo order: shown in the trade history. */
export type TradeSource = "manual" | "sniper" | "quick" | "grid" | "copy";

/** Prices an order without trading. */
export const previewOrder = (o: OrderInput) => call<{ fill: DemoFill; symbol: string }>("/demo/order", { ...o, preview: true });

/** Places a demo order at the live market (filled about a second later, like a real one). */
export async function placeOrder(o: OrderInput) {
  // Auto-insure (Settings, Safety, or the Instant tab): every buy asks for insurance.
  if (o.side === "buy" && o.shield === undefined && featuresNow().shield && getSettings().safety.auto_insure) o = { ...o, shield_auto: true };
  const res = await call<{ fill: DemoFill; symbol: string; cash_usd: number; realized_usd: number | null; shield?: import("./shield").ShieldResult | null }>("/demo/order", o);
  refreshDemo();
  if (res.shield) announceInsurance(res.shield);
  return res;
}

/** The insurance part of a buy, as a toast (every buy path: ticket, Instant, sniper, copy). */
function announceInsurance(s: import("./shield").ShieldResult) {
  if (s.ok) {
    const usd = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
    pushToast({ tone: "good", title: "Insured by Kixo", body: `${usd(s.payout_usd)} back if it falls 70% within the hour · paid ${usd(s.premium_usd)}` });
  } else {
    pushToast({ tone: "info", title: s.auto ? "Bought without insurance" : "Bought, not insured", body: s.error });
  }
}

export async function resetDemo() {
  await call("/demo/reset", {});
  await refreshDemo();
}

/** Readable message from a gateway error. */
export function orderError(e: unknown) {
  const m = e instanceof Error ? e.message : String(e);
  if (/demo_|does not exist|not set up/i.test(m)) return "Demo trading is being set up, try again soon";
  return m.length > 160 ? "Order failed, try again" : m;
}
