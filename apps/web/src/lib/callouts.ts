"use client";
/* Kixo Callouts (gateway callouts.rs, migration 0023): a trader calls a coin at its live
   market cap, their followers hear about it, and Kixo scores every call from the market
   for 7 days: highest since the call, whether it doubled before it halved, where it was
   after 1 and 24 hours, the caller's own plan, and whether the caller sold right after. */
import { useEffect, useState } from "react";
import { GATEWAY_HTTP } from "./gateway";
import { accessToken } from "./account";

/** A caller's record over a period, with the Kixo Caller Score (0 to 100). */
export type CallerRecord = {
  calls: number;
  hits: number;
  hit_rate: number | null;
  halved: number;
  median_peak_x: number | null;
  median_x_24h: number | null;
  sold_soon: number;
  score: number;
  best_x: number | null;
};

export type Callout = {
  id: number;
  handle: string | null;
  display_name: string | null;
  avatar_url: string | null;
  mint: string;
  symbol: string;
  image: string | null;
  note: string;
  target_x: number | null;
  stop_pct: number | null;
  entry_mc: number;
  now_mc: number;
  x_now: number | null;
  peak_x: number | null;
  low_x: number | null;
  x_1h: number | null;
  x_24h: number | null;
  /** Minutes from the call to the first 2x, or to the first halving. */
  doubled_mins: number | null;
  halved_mins: number | null;
  plan: "target" | "stop" | null;
  caller_held: boolean;
  caller_sold_mins: number | null;
  dump_chance: number | null;
  danger: boolean;
  /** Unix seconds. */
  created_at: number;
  open: boolean;
  caller?: CallerRecord;
};

export type Leader = CallerRecord & { handle: string; display_name: string; avatar_url: string; best: { symbol: string; mint: string; peak_x: number } | null };

/** A caller's earned rank from their whole record (the same rule as the gateway's
 *  callouts::rank): none before the first call, New caller, Caller at 3 calls, Pro Caller at
 *  10 calls and score 60, Top Caller at 25 calls and score 75. */
export function rankOf(r: CallerRecord | null | undefined): { key: "new" | "caller" | "pro" | "top"; label: string; score: number; calls: number } | null {
  if (!r || r.calls === 0) return null;
  const base = { score: Math.round(r.score), calls: r.calls };
  if (r.calls >= 25 && r.score >= 75) return { key: "top", label: "Top Caller", ...base };
  if (r.calls >= 10 && r.score >= 60) return { key: "pro", label: "Pro Caller", ...base };
  if (r.calls >= 3) return { key: "caller", label: "Caller", ...base };
  return { key: "new", label: "New caller", ...base };
}

export type Eligibility = { can_call: boolean; reason: string | null; next_at: number | null; wait_mins: number | null; handle: string | null; trades: number; min_trades: number; cooldown_hours: number };
export type CallerPage = { record_30d: CallerRecord; record_all: CallerRecord; items: Callout[]; eligibility?: Eligibility };

async function call<T>(path: string, init: RequestInit = {}, auth = false): Promise<T> {
  const token = accessToken();
  if (auth && !token) throw new Error("Sign in first");
  const res = await fetch(`${GATEWAY_HTTP}${path}`, {
    ...init,
    cache: "no-store",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json", ...(init.headers ?? {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(callError(text || `Request failed (${res.status})`));
  return JSON.parse(text) as T;
}

/** A readable message from a gateway error. */
export function callError(m: string) {
  if (/not set up/i.test(m)) return "Callouts are being set up, try again soon";
  return m;
}

export type FeedSort = "new" | "top";
export const getFeed = (scope: "everyone" | "following", before?: number, sort: FeedSort = "new") =>
  call<{ items: Callout[] }>(`/callouts?scope=${scope}${before ? `&before=${before}` : ""}${sort === "top" ? "&sort=top" : ""}`, {}, scope === "following");

/** A coin several traders called in the last 24 hours, against its first call. */
export type HotCoin = { mint: string; symbol: string; image: string | null; callers: number; first_at: number; first_mc: number; now_mc: number; x_since_first: number | null };
export type Summary = {
  calls_24h: number;
  callers_24h: number;
  doubled_24h: number;
  best_24h: { id: number; mint: string; symbol: string; peak_x: number; handle: string | null } | null;
  hot: HotCoin[];
  top_callers: Leader[];
};
export const getSummary = () => call<Summary>("/callouts/summary");
export const getCoinCalls = (mint: string) => call<{ items: Callout[] }>(`/callouts/coin/${mint}`);
export const getLeaders = (period: "24h" | "7d" | "30d") => call<{ period: string; min_calls: number; items: Leader[] }>(`/callouts/leaders?period=${period}`);
export const getMine = () => call<CallerPage>("/callouts/me", {}, true);
export const getCaller = (handle: string) => call<CallerPage>(`/callouts/u/${encodeURIComponent(handle)}`);
export const makeCall = (b: { mint: string; note: string; target_x?: number; stop_pct?: number }) => call<Callout>("/callouts", { method: "POST", body: JSON.stringify(b) }, true);

/** Calls on one coin, refreshed every 30 seconds; empty when there are none or on error. */
export function useCoinCalls(mint: string, on = true) {
  const [items, setItems] = useState<Callout[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    const load = () => getCoinCalls(mint).then((r) => alive && setItems(r.items)).catch(() => {});
    load();
    const id = setInterval(load, 30_000);
    const again = () => setTick((t) => t + 1);
    window.addEventListener("kixo:callout", again);
    return () => {
      alive = false;
      clearInterval(id);
      window.removeEventListener("kixo:callout", again);
    };
  }, [mint, on, tick]);
  return on ? items : [];
}

/** 2.4x, 0.62x */
export const xs = (x: number | null | undefined) => (x == null ? "–" : `${x.toFixed(x >= 10 ? 0 : 2)}x`);
/** +140%, −38% */
export const pctOfX = (x: number | null | undefined) => (x == null ? "–" : `${x >= 1 ? "+" : "−"}${Math.abs((x - 1) * 100).toFixed(Math.abs(x - 1) >= 1 ? 0 : 1)}%`);
/** 45m, 3h, 2d */
export function mins(m: number) {
  if (m < 60) return `${Math.max(0, Math.round(m))}m`;
  if (m < 48 * 60) return `${Math.round(m / 60)}h`;
  return `${Math.round(m / 1440)}d`;
}
export const ago = (unix: number) => mins((Date.now() / 1000 - unix) / 60);
