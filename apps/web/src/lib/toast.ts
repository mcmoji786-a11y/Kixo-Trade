"use client";

import { useSyncExternalStore } from "react";
import { getSettings, playTone } from "./settings";

/* Small in-app notifications (top right). Anything can push one; they fade after a
   few seconds or on click. A notification with an action stays longer. */
/** `kind` ties a pop-up to a notification setting; pop-ups without one always show. */
export type Toast = {
  id: number;
  tone: "good" | "bad" | "info";
  title: string;
  body?: string;
  href?: string;
  kind?: "trade" | "exit" | "sniper" | "ai";
  /** A large figure under the title, such as a trade's P&L. */
  figure?: string;
  /** One button, such as "View card". */
  action?: { label: string; onClick: () => void };
  /** A row of buttons, such as an AI alert's Buy and Sell. */
  actions?: { label: string; tone: "good" | "bad" | "info"; onClick: () => void }[];
  /** How long it stays, in ms (set by pushToast). */
  life?: number;
  /** A filled trade: shown with the trade layout (lib/trade-toast.ts). */
  trade?: TradeNote;
};

export type TradeNote = {
  side: "buy" | "sell";
  venue: "demo" | "real";
  symbol: string;
  mint: string;
  usd: number | null;
  sol: number;
  tokens: number | null;
  priceUsd: number | null;
  feeUsd: number | null;
  /** Sells: profit and its share of the cost. */
  pnl: number | null;
  pnlPct: number | null;
};

let toasts: Toast[] = [];
let next = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const LIFE_MS = 7_000;
const MAX = 4;

export function pushToast(t: Omit<Toast, "id">): number {
  if (t.kind) {
    const n = getSettings().notifications;
    if ((t.kind === "trade" && !n.trades) || (t.kind === "exit" && !n.exits) || (t.kind === "sniper" && !n.sniper) || (t.kind === "ai" && n.ai_alerts === false)) return 0;
    if (n.sound && t.kind !== "sniper") playTone(t.tone !== "bad");
  }
  const id = next++;
  const life = t.trade ? 12_000 : t.action || t.actions?.length ? 14_000 : LIFE_MS;
  toasts = [{ ...t, id, life }, ...toasts].slice(0, MAX);
  emit();
  setTimeout(() => dismissToast(id), life);
  return id;
}

export function dismissToast(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

const EMPTY: Toast[] = [];
export function useToasts() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => toasts,
    () => EMPTY,
  );
}
