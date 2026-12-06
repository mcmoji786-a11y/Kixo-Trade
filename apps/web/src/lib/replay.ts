"use client";
/* Replays (gateway replay.rs, admin switch "replay"): a coin's chart played back with a
   trade's buys and sells, and where Kixo AI called the coin. Opened from anywhere with
   openReplay(); <ReplayHost /> in the app layout shows it. */
import { useSyncExternalStore } from "react";
import { GATEWAY_HTTP } from "./gateway";
import { accessToken } from "./account";

export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };
export type AiCall = { dump: number; pump: number; at: number; trades: number | null };
export type ReplayData = {
  mint: string;
  symbol: string;
  /** Full name and picture, when the gateway knows them. */
  name?: string;
  image?: string | null;
  launched: number | null;
  candle_secs: number;
  /** "mcap_sol" (Kixo's own chart) or "usd" (the pool's price history): only moves matter. */
  unit: string;
  /** SOL in USD when the replay was read (older saved replays have none). */
  sol_usd?: number | null;
  candles: Candle[];
  ai: { score: AiCall | null; early: AiCall | null; window_s: number; early_window_s: number } | null;
  /** Dev trades and big trades (2 SOL+) Kixo still holds for the coin, oldest first. */
  moments?: { ts: number; buy: boolean; sol: number; mc_sol: number; dev: boolean; wallet: string }[];
  /** The dev's record in this coin, when known. */
  dev?: { bought_sol: number; sold_sol: number; sold_share: number; last_ts: number } | null;
};

/** One buy or sell of the trade being replayed (none: the coin's own story). */
export type ReplayMark = { ts: number; side: "buy" | "sell"; usd: number | null; price: number; realized: number | null; realizedPct?: number | null };
/** `ids`: the user's own demo trades (for sharing); `data`: a saved replay already loaded
 *  (the share page), so nothing is fetched. */
export type ReplaySpec = { mint: string; symbol: string; image?: string | null; who: string; marks: ReplayMark[]; ids?: number[]; data?: ReplayData; end?: number };
/** A replay saved for its share link (gateway replay.rs `share`). */
export type SharedReplay = { id: string; kind: "coin" | "demo"; who: string; marks: ReplayMark[]; created: number; data: ReplayData };

let current: ReplaySpec | null = null;
const subs = new Set<() => void>();

export function openReplay(s: ReplaySpec) {
  current = s;
  subs.forEach((f) => f());
}

export function closeReplay() {
  current = null;
  subs.forEach((f) => f());
}

export function useReplay() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => current,
    () => null,
  );
}

export async function fetchReplay(mint: string): Promise<ReplayData> {
  const r = await fetch(`${GATEWAY_HTTP}/replay/${mint}`, { cache: "no-store" });
  if (!r.ok) throw new Error(r.status === 404 ? "Replays are switched off" : "The chart could not load");
  return r.json();
}

/** The trades of one position: every buy and sell of this coin in the same round, from
 *  the first buy before `ts` to the last sell after it (a new buy after a full exit starts
 *  a new position). Oldest first. */
export function positionOf<T extends { id?: number; mint: string; side: "buy" | "sell"; ts: string; tokens?: number | null; round?: number }>(all: T[], pick: T): T[] {
  const same = all.filter((t) => t.mint === pick.mint && (pick.round == null || t.round === pick.round)).sort((a, b) => +new Date(a.ts) - +new Date(b.ts));
  // Split into positions: one ends when its tokens are all sold (when amounts are known),
  // otherwise at a buy that follows a sell.
  const groups: T[][] = [];
  let cur: T[] = [];
  let held = 0;
  for (const t of same) {
    const known = t.tokens != null;
    const closed = cur.length > 0 && (known ? held <= 1e-9 : cur[cur.length - 1].side === "sell" && t.side === "buy");
    if (closed) {
      groups.push(cur);
      cur = [];
      held = 0;
    }
    cur.push(t);
    if (known) held += (t.side === "buy" ? 1 : -1) * Number(t.tokens);
  }
  if (cur.length) groups.push(cur);
  return groups.find((g) => g.some((x) => x === pick || (x.id != null && x.id === pick.id))) ?? [pick];
}

export { callWord } from "./replay-model";

/** A Portfolio (demo) trade's position as replay marks. */
export function demoMarks(list: { side: "buy" | "sell"; ts: string; usd: number; price_usd: number; realized_usd: number | null }[]): ReplayMark[] {
  return list.map((t) => ({ ts: Math.floor(+new Date(t.ts) / 1000), side: t.side, usd: Number(t.usd), price: Number(t.price_usd), realized: t.realized_usd == null ? null : Number(t.realized_usd) }));
}

/** A trader's public trades as replay marks (amounts may be hidden). */
export function socialMarks(list: { side: "buy" | "sell"; ts: string; usd: number | null; price_usd: number; realized_usd: number | null; realized_pct?: number | null }[]): ReplayMark[] {
  return list.map((t) => ({ ts: Math.floor(+new Date(t.ts) / 1000), side: t.side, usd: t.usd, price: Number(t.price_usd), realized: t.realized_usd, realizedPct: t.realized_pct ?? null }));
}

/** Saves the replay on the server and returns its share id. The server builds it from its
 *  own chart and AI calls and reads demo trades itself, so a shared replay is never edited. */
export async function shareReplay(spec: ReplaySpec): Promise<string> {
  const token = accessToken();
  if (!token) throw new Error("Sign in to share a replay");
  const body = spec.marks.length ? { kind: "demo", mint: spec.mint, ids: spec.ids ?? [] } : { kind: "coin", mint: spec.mint };
  const r = await fetch(`${GATEWAY_HTTP}/replay/share`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(text || "Could not share this replay");
  return (JSON.parse(text) as { id: string }).id;
}

export const replayUrl = (id: string) => `${typeof window === "undefined" ? "" : window.location.origin}/r/${id}`;
