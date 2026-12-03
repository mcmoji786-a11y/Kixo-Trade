"use client";

import { useEffect, useState } from "react";
import { GATEWAY_HTTP, GATEWAY_WS, type BookSnapshot, type Candle, type DexHistory, type TradeRow, type Wallets } from "@/lib/gateway";

export type BookState =
  | { status: "loading" }
  /** Not on our decoder. `empty`: no pool or trades found for it either (checked again
   *  every 10 s), so the page says so instead of loading forever. */
  | { status: "untracked"; empty?: boolean }
  /** Not a pump.fun launch we decode: history from its main Solana DEX pool. */
  | { status: "dex"; history: DexHistory }
  | { status: "live"; source: string; pool: string | null; trades: TradeRow[]; whales: TradeRow[]; marked: TradeRow[]; candles: Candle[]; candleSecs: number; supply: number };

const MAX_TRADES = 500;
const MAX_MARKED = 300;

/** Adds a live trade to the tape. Dev, sniper and bundler trades pushed off its end move
 *  to `marked`, so the column's filters keep listing them. */
function withTrade<B extends { trades: TradeRow[]; whales: TradeRow[]; marked: TradeRow[] }>(b: B, t: TradeRow): B {
  const all = [t, ...b.trades];
  const dropped = all.slice(MAX_TRADES).filter((r) => r.dev || r.sniper || r.bundler);
  return {
    ...b,
    trades: all.slice(0, MAX_TRADES),
    whales: t.whale ? [t, ...b.whales].slice(0, 100) : b.whales,
    marked: dropped.length ? [...dropped, ...b.marked].slice(0, MAX_MARKED) : b.marked,
  };
}

/** Folds one trade into the base candles (same rule as the gateway). */
function addTrade(candles: Candle[], secs: number, t: TradeRow): Candle[] {
  const bucket = t.ts - (((t.ts % secs) + secs) % secs);
  const last = candles[candles.length - 1];
  if (last && last.t === bucket) {
    const next = { ...last, h: Math.max(last.h, t.mc_sol), l: Math.min(last.l, t.mc_sol), c: t.mc_sol, v: last.v + t.sol };
    return [...candles.slice(0, -1), next];
  }
  if (last && bucket < last.t) return [...candles.slice(0, -1), { ...last, v: last.v + t.sol }];
  const o = last ? last.c : t.mc_sol;
  return [...candles, { t: bucket, o, h: Math.max(o, t.mc_sol), l: Math.min(o, t.mc_sol), c: t.mc_sol, v: t.sol }];
}

/** Live trade book for one launch over its own WebSocket, with reconnect. */
/** Graduated pump.fun coins stay live: the gateway streams their PumpSwap pool into the
 *  same book. Other DEX coins fall back to polled pool history. */
export function useTokenBook(mint: string): BookState {
  const [state, setState] = useState<{ mint: string; book: BookState }>({ mint, book: { status: "loading" } });

  useEffect(() => {
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    let delay = 1000;
    const set = (fn: (b: BookState) => BookState) => setState((s) => ({ mint, book: fn(s.mint === mint ? s.book : { status: "loading" }) }));

    // DEX history, refreshed every 10 s (the gateway caches it for everyone).
    let dexTimer: ReturnType<typeof setInterval> | undefined;
    const loadDex = (onMissing?: () => void) => {
      let found = false;
      const load = async () => {
        try {
          const res = await fetch(`${GATEWAY_HTTP}/token/${encodeURIComponent(mint)}/dex`, { cache: "no-store" });
          if (closed) return;
          // `null`: no pool known yet (or the indexer is busy); try again next round.
          const history = res.ok ? ((await res.json()) as DexHistory | null) : null;
          if (closed) return;
          // A clear "none" (not a busy provider): tell the page there is nothing to load.
          if (res.ok && !history && !found) set((b) => (b.status === "untracked" && !b.empty ? { status: "untracked", empty: true } : b));
          if (!history) {
            if (!found && onMissing) {
              clearInterval(dexTimer);
              onMissing();
            }
            return;
          }
          found = true;
          set(() => ({ status: "dex", history }));
        } catch {
          // keep what we have
        }
      };
      load();
      dexTimer = setInterval(load, 10_000);
    };

    // A live book that arrived without candles while the pool chart is on screen waits
    // here, its trades folded in. It takes over when a book with candles comes, or after
    // PENDING_MS if none does (the gateway's history load failed): trades keep moving
    // instead of the chart sitting on old history.
    let pending: Extract<BookState, { status: "live" }> | null = null;
    let pendingSince = 0;
    const PENDING_MS = 20_000;
    const promote = () => {
      if (!pending || Date.now() - pendingSince < PENDING_MS || pending.candles.length === 0) return;
      const live = pending;
      pending = null;
      set((prev) => (prev.status === "dex" ? live : prev));
    };

    const connect = () => {
      const ws = new WebSocket(`${GATEWAY_WS}/ws/token/${encodeURIComponent(mint)}`);
      socket = ws;
      let untracked = false;
      ws.onmessage = (e) => {
        delay = 1000;
        const msg = JSON.parse(e.data) as { type: "book"; book: BookSnapshot } | { type: "trade"; trade: TradeRow } | { type: "untracked" };
        if (msg.type === "untracked") {
          untracked = true;
          // The early history call already found no pool: say so at once (still checked
          // again every 10 s).
          set(() => (noPool ? { status: "untracked", empty: true } : { status: "untracked" }));
          loadDex();
        } else if (msg.type === "book") {
          const b = msg.book;
          const live: BookState = { status: "live", source: b.source, pool: b.pool, trades: b.trades, whales: b.whales ?? b.trades.filter((t) => t.whale), marked: b.marked ?? [], candles: b.candles, candleSecs: b.candle_secs, supply: b.supply };
          // A book without candles yet (its history is still loading on the gateway) does
          // not replace a pool chart already on screen; the next book, with candles, does.
          set((prev) => {
            if (b.candles.length === 0 && prev.status === "dex" && prev.history.candles?.length) {
              if (!pending) pendingSince = Date.now();
              pending = live as Extract<BookState, { status: "live" }>;
              return prev;
            }
            pending = null;
            return live;
          });
        } else {
          if (pending) {
            const t = msg.trade;
            pending = { ...withTrade(pending, t), candles: addTrade(pending.candles, pending.candleSecs, t) };
            promote();
          }
          set((b) =>
            b.status !== "live"
              ? b
              : { ...withTrade(b, msg.trade), candles: addTrade(b.candles, b.candleSecs, msg.trade) },
          );
        }
      };
      ws.onclose = () => {
        if (closed || untracked) return;
        retry = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 15000);
      };
    };
    connect();
    // Ask for the pool history at once, next to the live book: whichever comes first
    // fills the chart, so it is never empty on open; the live book takes over once it
    // has candles.
    let noPool = false;
    const early = setTimeout(async () => {
      try {
        const res = await fetch(`${GATEWAY_HTTP}/token/${encodeURIComponent(mint)}/dex`);
        const history = res.ok ? ((await res.json()) as DexHistory | null) : null;
        if (res.ok && !history) {
          noPool = true;
          set((b) => (b.status === "untracked" && !b.empty ? { status: "untracked", empty: true } : b));
        }
        if (!closed && history?.candles?.length) set((b) => (b.status === "loading" || (b.status === "live" && b.candles.length === 0) ? { status: "dex", history } : b));
      } catch {
        // the live book will come
      }
    }, 0);
    return () => {
      closed = true;
      clearTimeout(early);
      clearTimeout(retry);
      clearInterval(dexTimer);
      // Closing a socket that is still connecting logs a browser error (React's
      // development double-mount does this); close it once it opens instead.
      if (socket?.readyState === WebSocket.CONNECTING) {
        const s = socket;
        s.onopen = () => s.close();
        s.onmessage = null;
      } else socket?.close();
    };
  }, [mint]);

  return state.mint === mint ? state.book : { status: "loading" };
}

/** Holders, top traders, dev and snipers: every 3 s while their tab is shown, every 15 s
 *  otherwise (so the tab counts are there and the list is ready when it opens). */
export function useWallets(mint: string, enabled: boolean, focus: string | null, shown = true) {
  const [data, setData] = useState<{ key: string; wallets: Wallets | null }>({ key: "", wallets: null });
  const key = `${mint}|${focus ?? ""}`;

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = async () => {
      try {
        const q = focus ? `?wallet=${encodeURIComponent(focus)}` : "";
        const res = await fetch(`${GATEWAY_HTTP}/token/${encodeURIComponent(mint)}/wallets${q}`, { cache: "no-store" });
        if (res.ok && alive) setData({ key, wallets: (await res.json()) as Wallets | null });
      } catch {
        // keep the last good value
      }
    };
    load();
    const id = setInterval(load, shown ? 3000 : 15_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [mint, enabled, focus, key, shown]);

  return data.key === key ? data.wallets : null;
}
