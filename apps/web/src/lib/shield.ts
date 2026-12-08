"use client";

import { GATEWAY_HTTP } from "./gateway";
import { accessToken } from "./account";

/* Kixo Insurance (gateway shield.rs; the code keeps its first name, Shield): a demo rug
   cover priced by Kixo AI. A buy in the first minutes after the AI's 2-minute read can be
   insured; if the coin falls to 30% of the buy price within the hour, 70% of the covered
   amount becomes a claim in the user's Insurance wallet, from where they check the proof
   and move it to their own main balance. */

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
  entry_price_usd: number;
  chance: number;
  bought_at: string;
  ends_at: string;
  status: "active" | "paid" | "expired" | "void";
  low_x: number | null;
  low_at?: number | null;
  payout_usd: number | null;
  moved_at?: string | null;
  round: number;
};

export type Mine = { covers: ShieldCover[]; wallet_usd: number; claims_waiting: number; wallet_ready: boolean };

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
  /** Recent coins: [insured 1 / refused 0, lowest price in the hour as a share of the read's]. */
  dots?: [number, number][];
  pool: { covers: number; active: number; paid: number; covered_usd: number; premiums_usd: number; payouts_usd: number } | null;
};

export type ClaimProof = {
  cover: ShieldCover;
  /** [unix s, open, high, low, close] as multiples of the price at the buy. */
  chart: [number, number, number, number, number][];
  chart_kept: boolean;
  from: number;
  ends: number;
  ai: { dump: number; at: number } | null;
};

/** The order response's insurance part (demo.rs with `shield` or `shield_auto`). */
export type ShieldResult = { ok: true; cover_usd: number; premium_usd: number; payout_usd: number; ends_at: string } | { ok: false; error: string; auto?: boolean };

function headers(auth: boolean): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json" };
  if (auth) {
    const t = accessToken();
    if (!t) throw new Error("Sign in first");
    h.authorization = `Bearer ${t}`;
  }
  return h;
}

async function req<T>(path: string, auth = false, body?: unknown): Promise<T> {
  const res = await fetch(`${GATEWAY_HTTP}${path}`, { method: body === undefined ? "GET" : "POST", headers: headers(auth), cache: "no-store", body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(text || `Request failed (${res.status})`);
  return JSON.parse(text) as T;
}

export const shieldQuote = (mint: string, usd?: number) => req<ShieldQuote>(`/shield/quote?mint=${encodeURIComponent(mint)}${usd && usd > 0 ? `&usd=${usd}` : ""}`);
export const shieldStats = () => req<ShieldStats>("/shield/stats");
export const myInsurance = () =>
  req<Mine>("/shield/mine", true).then((r) => ({ ...r, covers: Array.isArray(r.covers) ? r.covers : [] }));
export const claimProof = (id: number) => req<ClaimProof>(`/shield/claim/${id}`, true);
/** Moves one claim (or all waiting ones) from the Insurance wallet to the main balance. */
export const moveClaims = (id?: number) => req<{ moved_usd: number; claims: number; cash_usd: number | null }>("/shield/move", true, id == null ? {} : { id });

export type FeedItem = {
  id: number;
  handle: string | null;
  avatar: string | null;
  mint: string;
  symbol: string;
  cover_usd: number;
  premium_usd: number;
  payout_usd: number | null;
  payout_rate: number;
  status: ShieldCover["status"];
  low_x: number | null;
  bought_at: string;
  settled_at: string | null;
};
/** The latest policies on Kixo (public names only). */
export const shieldFeed = () => req<{ items: FeedItem[] }>("/shield/feed");
