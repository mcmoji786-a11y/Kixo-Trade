"use client";

import { GATEWAY_HTTP } from "./gateway";
import { accessToken } from "./account";

/* Kixo Shield (gateway shield.rs): a demo rug cover priced by Kixo AI. A buy in the first
   minutes after the AI's 2-minute read can add it; if the coin falls to 30% of the buy
   price within the hour, 70% of the covered amount comes back to the demo balance. */

export type ShieldQuote =
  | {
      available: true;
      premium_rate: number;
      payout_rate: number;
      trigger: number;
      chance: number;
      premium_usd: number | null;
      payout_usd: number | null;
      offer_ends_in: number | null;
      cover_minutes: number;
      max_cover_usd: number;
    }
  | { available: false; why: string; on: boolean };

export type ShieldCover = {
  id: number;
  mint: string;
  symbol: string;
  cover_usd: number;
  premium_usd: number;
  payout_rate: number;
  trigger_x: number;
  chance: number;
  bought_at: string;
  ends_at: string;
  status: "active" | "paid" | "expired" | "void";
  low_x: number | null;
  payout_usd: number | null;
};

export type ShieldStats = {
  on: boolean;
  window_h: number;
  design: { payout: number; trigger: number; cap: number; load: number; pause: number; look_h: number } | null;
  adjust: number;
  expected_crashes: number;
  paused: boolean;
  record: {
    scored: number;
    offered: { coins: number; crashed: number | null; premiums: number; payouts: number; loss_ratio: number | null };
    too_risky: { coins: number; crashed: number | null };
    paused: { coins: number; crashed: number | null };
  };
  refused_crashed: { mint: string; symbol: string; at: number; chance: number; low_x: number }[];
  pool: { covers: number; active: number; paid: number; covered_usd: number; premiums_usd: number; payouts_usd: number } | null;
};

/** The order response's Shield part (demo.rs with `shield: true`). */
export type ShieldResult = { ok: true; cover_usd: number; premium_usd: number; payout_usd: number; ends_at: string } | { ok: false; error: string };

async function get<T>(path: string, auth = false): Promise<T> {
  const headers: Record<string, string> = {};
  if (auth) {
    const t = accessToken();
    if (!t) throw new Error("Sign in first");
    headers.authorization = `Bearer ${t}`;
  }
  const res = await fetch(`${GATEWAY_HTTP}${path}`, { headers, cache: "no-store" });
  const text = await res.text();
  if (!res.ok) throw new Error(text || `Request failed (${res.status})`);
  return JSON.parse(text) as T;
}

export const shieldQuote = (mint: string, usd?: number) =>
  get<ShieldQuote>(`/shield/quote?mint=${encodeURIComponent(mint)}${usd && usd > 0 ? `&usd=${usd}` : ""}`);
export const shieldStats = () => get<ShieldStats>("/shield/stats");
export const myCovers = () => get<{ covers: ShieldCover[] }>("/shield/mine", true).then((r) => (Array.isArray(r.covers) ? r.covers : []));
