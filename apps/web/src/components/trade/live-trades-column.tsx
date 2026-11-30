"use client";
/* Trade page, wide screens: the coin's trades as they land, in a column next to the chart
   (value, market cap at the trade, wallet, age), so the tape is always in view. A filter
   picks who to show (dev, smart money, whales, early buyers, bundlers). While this column
   is on screen the panel below leaves out its own Trades and Whales tabs, so nothing is
   shown twice. */
import { RowsSkeleton } from "@/components/ui/skeleton";
import { useEffect, useState } from "react";
import { GATEWAY_HTTP, shortAddress, usd, type DexTrade, type TradeRow } from "@/lib/gateway";
import type { BookState } from "./use-token-book";
import { openWalletTracker } from "@/lib/tracker";
import { useCoinLabels, useSmartWallets } from "@/lib/labels";

type Row = { key: string; ts: number; wallet: string; buy: boolean; usd: number | null; mcUsd: number | null; dev: boolean; whale: boolean; sniper: boolean; bundler: boolean };
type Who = "all" | "dev" | "smart" | "whale" | "sniper" | "bundler";
const WHO: { key: Who; label: string }[] = [
  { key: "all", label: "All" },
  { key: "dev", label: "Dev" },
  { key: "smart", label: "Smart" },
  { key: "whale", label: "Whales" },
  { key: "sniper", label: "Early" },
  { key: "bundler", label: "Bundles" },
];

function liveRow(t: TradeRow, solUsd: number | null): Row {
  return {
    key: t.signature,
    ts: t.ts,
    wallet: t.wallet,
    buy: t.is_buy,
    usd: solUsd ? t.sol * solUsd : null,
    mcUsd: solUsd ? t.mc_sol * solUsd : null,
    dev: t.dev,
    whale: t.whale,
    sniper: t.sniper,
    bundler: !!t.bundler,
  };
}

/** Rows from several sources, each trade once, newest first. */
function mergeRows(...lists: Row[][]): Row[] {
  const seen = new Set<string>();
  const out: Row[] = [];
  for (const list of lists) {
    for (const r of list) {
      if (seen.has(r.key)) continue;
      seen.add(r.key);
      out.push(r);
    }
  }
  return out.sort((a, b) => b.ts - a.ts);
}

function rows(book: BookState, solUsd: number | null, supply: number | null): Row[] {
  if (book.status === "live") {
    return book.trades.map((t) => liveRow(t, solUsd));
  }
  if (book.status === "dex") {
    return book.history.trades.slice(0, 200).map((t: DexTrade) => ({
      key: t.signature,
      ts: t.ts,
      wallet: t.wallet,
      buy: t.is_buy,
      usd: t.usd,
      mcUsd: supply ? t.price_usd * supply : null,
      dev: false,
      whale: solUsd ? t.usd / solUsd >= 5 : false,
      sniper: false,
      bundler: false,
    }));
  }
  return [];
}

export type MarketTrades = {
  dev: { wallet: string; pct: number | null; coins: number | null; graduated: number | null } | null;
  whale_usd: number;
  whales: DexTrade[];
  dev_trades: DexTrade[];
  ok: boolean;
} | null;

/** The coin's whale and creator trades from the whole market (gateway market-trades),
 *  refreshed every two minutes: the live book only has what Kixo saw since it started watching. */
export function useMarketTrades(mint: string) {
  const [state, setState] = useState<{ mint: string; v: MarketTrades }>({ mint, v: null });
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch(`${GATEWAY_HTTP}/token/${encodeURIComponent(mint)}/market-trades`, { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<MarketTrades>) : null))
        .then((v) => alive && v && setState({ mint, v }))
        .catch(() => {});
    // A few seconds after the page opens, so the chart's history goes first.
    const first = setTimeout(load, 5_000);
    const id = setInterval(load, 120_000);
    return () => {
      alive = false;
      clearTimeout(first);
      clearInterval(id);
    };
  }, [mint]);
  return state.mint === mint ? state.v : null;
}

function fromMarket(t: DexTrade, supply: number | null, dev: string | null, solUsd: number | null): Row {
  return {
    key: t.signature,
    ts: t.ts,
    wallet: t.wallet,
    buy: t.is_buy,
    usd: t.usd,
    mcUsd: supply ? t.price_usd * supply : null,
    dev: !!dev && t.wallet === dev,
    whale: solUsd ? t.usd / solUsd >= 5 || t.usd >= 1000 : t.usd >= 1000,
    sniper: false,
    bundler: false,
  };
}

function age(secs: number) {
  if (secs < 60) return `${Math.max(0, Math.floor(secs))}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h`;
  return `${Math.floor(secs / 86400)}d`;
}

export function LiveTradesColumn({ mint, book, solUsd, supply, now }: { mint: string; book: BookState; solUsd: number | null; supply: number | null; now: number }) {
  const [who, setWho] = useState<Who>("all");
  const smart = useSmartWallets();
  const market = useMarketTrades(mint);
  const devWallet = market?.dev?.wallet ?? null;
  const labels = useCoinLabels(mint);
  // Rows are flagged from the creator (market data) and the coin's wallet labels too: a
  // sniper's or bundler's later trades, and rows made before the wallet was known as one.
  const markDev = (r: Row): Row => {
    const l = r.wallet ? labels[r.wallet] : undefined;
    return {
      ...r,
      dev: r.dev || (!!devWallet && r.wallet === devWallet) || !!l?.includes("dev"),
      sniper: r.sniper || !!l?.includes("sniper"),
      bundler: r.bundler || !!l?.includes("bundler"),
    };
  };
  const all = rows(book, solUsd, supply).map(markDev);
  // A filter lists every matching trade Kixo holds, not just the recent tape: the book's
  // whale list (however old) and its launch, dev, sniper and bundler trades. Whales and
  // Dev also reach back over the whole market's last day.
  const labelled = book.status === "live" ? [...book.whales, ...book.marked].map((t) => markDev(liveRow(t, solUsd))) : [];
  const fromWide = who === "whale" && market ? market.whales : who === "dev" && market ? market.dev_trades : [];
  const base = who === "all" ? all : mergeRows(all, labelled, fromWide.map((t) => fromMarket(t, supply, devWallet, solUsd)));
  const list = who === "all" ? base.slice(0, 150) : base.filter((r) => (who === "smart" ? smart.has(r.wallet) : r[who])).slice(0, 400);
  const d = market?.dev;
  const note =
    who === "whale" && market?.ok
      ? `Trades of $${market.whale_usd.toLocaleString()}+ from the whole market, last 24 hours`
      : who === "dev" && d
        ? `Creator ${shortAddress(d.wallet)}${d.pct != null ? ` holds ${d.pct.toFixed(1)}%` : ""}${d.coins != null ? ` · made ${d.coins} coin${d.coins === 1 ? "" : "s"}${d.graduated != null ? `, ${d.graduated} graduated` : ""}` : ""}`
        : who === "sniper" || who === "bundler"
          ? "Found when Kixo watched the launch; coins it did not watch from launch show none yet"
          : null;
  return (
    <section aria-label="Live trades" className="flex h-full min-h-0 flex-col bg-surface">
      <div className="no-scrollbar flex h-8 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border px-1.5" role="group" aria-label="Show trades by">
        {WHO.map((w) => (
          <button
            key={w.key}
            type="button"
            aria-pressed={who === w.key}
            onClick={() => setWho(w.key)}
            className={`h-6 shrink-0 rounded px-1.5 text-[11px] transition-colors ${who === w.key ? "bg-surface-3 text-text" : "text-muted hover:text-text-2"}`}
          >
            {w.label}
          </button>
        ))}
      </div>
      {note && <p className="shrink-0 border-b border-border px-3 py-1.5 text-[10.5px] leading-4 text-text-2">{note}</p>}
      <div className="grid h-7 shrink-0 grid-cols-[1fr_1fr_1fr_auto] items-center gap-2 border-b border-border px-3 text-[11px] text-muted">
        <span>Value</span>
        <span>MC</span>
        <span>Wallet</span>
        <span className="w-8 text-right">Age</span>
      </div>
      <ol className="min-h-0 flex-1 overflow-y-auto">
        {list.length === 0 &&
          (book.status === "loading" || (book.status === "untracked" && !book.empty) ? (
            <li>
              <RowsSkeleton rows={14} />
            </li>
          ) : (
            <li className="px-3 py-6 text-center text-xs text-muted">
              {book.status === "untracked" && book.empty ? "No recent trades found for this coin" : who === "all" ? "No trades yet" : "No trades from these wallets yet"}
            </li>
          ))}
        {list.map((r) => (
          <li key={r.key} className="row-in grid h-6 grid-cols-[1fr_1fr_1fr_auto] items-center gap-2 px-3 font-mono text-[11px] tabular-nums hover:bg-surface-2">
            <span className={r.buy ? "text-positive" : "text-negative"}>{r.usd == null ? "—" : usd(r.usd)}</span>
            <span className="text-text-2">{r.mcUsd == null ? "—" : usd(r.mcUsd)}</span>
            <span className="flex min-w-0 items-center gap-1">
              {r.wallet ? (
                <button type="button" onClick={() => openWalletTracker(r.wallet)} title={`Open ${r.wallet} in the Wallet Tracker`} className="truncate text-text-2 hover:text-text hover:underline">
                  {shortAddress(r.wallet)}
                </button>
              ) : (
                <span className="text-muted">—</span>
              )}
              {r.dev && <Tag tone="text-warning border-warning/30">Dev</Tag>}
              {!r.dev && smart.has(r.wallet) && <Tag tone="text-cyan border-cyan/30">S</Tag>}
              {!r.dev && r.whale && <Tag tone="text-text-2 border-border">W</Tag>}
            </span>
            <span className="w-8 text-right text-muted">{now ? age(now / 1000 - r.ts) : ""}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Tag({ tone, children }: { tone: string; children: React.ReactNode }) {
  return <span className={`shrink-0 rounded border px-1 font-sans text-[10px] leading-4 ${tone}`}>{children}</span>;
}
