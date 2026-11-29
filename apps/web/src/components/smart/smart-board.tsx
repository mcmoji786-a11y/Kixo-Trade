"use client";

import { WalletLink } from "@/components/tracker/wallet-tracker";
import { CopyButton } from "./copy-trading";
import { CopyHub } from "./copy-hub";
import { useCopies } from "@/lib/copy";

import { openWalletTracker } from "@/lib/tracker";
import { Fragment, useEffect, useRef, useState } from "react";
import { Activity, Brain, Check, ChevronDown, Copy as CopyIcon, Flame, Plus, Search } from "lucide-react";
import Link from "next/link";
import { tokenHref } from "@/lib/open-token";
import { TradeLink } from "@/components/token/trade-link";
import { GATEWAY_HTTP, GATEWAY_WS, sol, type TradeRow } from "@/lib/gateway";
import { Move } from "@/components/discover/token-table";
import { formatAge, useNow } from "@/components/radar/use-radar-feed";
import { Tick } from "@/components/token/tick";
import { useMonitor } from "@/lib/prefs";
import { WalletDot } from "@/components/monitor/wallet-dot";
import { LeaderDetail, TopHoldings } from "./leader-detail";
import {
  TradesToggle,
} from "@/components/monitor/wallet-trades";

type Leader = {
  wallet: string;
  coins: number;
  wins: number;
  win_rate: number;
  realized_sol: number;
  avg_hold_secs: number;
  last_trade: number;
  holding: string[];
  /** Coins on which copying it 3 s late was simulated, and that copy's return in %. */
  copy_coins: number;
  copy_return_pct: number | null;
  sol_balance: number | null;
};
type Board = {
  tracking_secs: number;
  leaders: Leader[];
  symbols: Record<string, string>;
};

const REFRESH_MS = 15_000;

/** The rules a wallet passes to be listed (gateway devs.rs), shown so users can judge. */
const RULES = [
  "Profit on 3+ coins",
  "60%+ of coins in profit",
  "3+ SOL realised, 0.5+ SOL a coin",
  "Holds a coin 1+ minute on average",
  "Under 12 trades a coin, 30 coins an hour",
  "Holds 10 or fewer coins at once",
  "Traded in the last day",
  "0.5+ SOL in the wallet now",
  "Human speed on chain",
  "Clone wallets merged",
];

const hold = (s: number) =>
  s >= 3600
    ? `${(s / 3600).toFixed(1)}h`
    : s >= 60
      ? `${Math.round(s / 60)}m`
      : `${s}s`;

/** Smart Money, laid out like a terminal: what these wallets did in figures, every wallet in
 *  one sortable, searchable board (a row opens its trades and holdings), and on the right
 *  what they are buying now and their trades as they happen. Wallets are picked
 *  automatically from Kixo's own decoded trades; bots that scalp every launch are left out. */
export function SmartMoneyBoard() {
  const [data, setData] = useState<Board | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch(`${GATEWAY_HTTP}/smart-money`, { cache: "no-store" });
        const body = (await res.json()) as Board;
        if (alive) {
          setData(body);
          setFailed(false);
        }
      } catch {
        if (alive) setFailed(true);
      }
    };
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const [sort, setSort] = useState<SortKey>("profit");
  const [q, setQ] = useState("");
  const [rulesOpen, setRulesOpen] = useState(false);
  // ?tab=copy opens Copy trading (links from toasts and other pages).
  const [view, setView] = useState<"wallets" | "copy">(() => (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("tab") === "copy" ? "copy" : "wallets"));
  const running = useCopies().filter((c) => c.status === "running").length;
  const all = data?.leaders ?? [];
  const ranked = sortLeaders(all, "profit");
  const rankOf = new Map(ranked.map((l, i) => [l.wallet, i + 1]));
  const leaders = sortLeaders(all, sort).filter((l) => !q.trim() || l.wallet.toLowerCase().includes(q.trim().toLowerCase()));
  const now = useNow();
  const moves = useRankMoves(ranked.map((l) => l.wallet));
  const live = useLeaderTrades(ranked.slice(0, 50).map((l) => l.wallet));
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (w: string) => setOpen((o) => (o === w ? null : w));
  const tradesOf = (w: string) => live.filter((t) => t.trade.wallet === w);
  const hours = data ? data.tracking_secs / 3600 : 0;
  const watched = data ? (hours >= 1 ? `${hours.toFixed(1)}h` : `${Math.round(hours * 60)}m`) : "—";
  const total = all.reduce((s, l) => s + l.realized_sol, 0);
  const avgWin = all.length ? all.reduce((s, l) => s + l.win_rate, 0) / all.length : null;
  const copyable = all.filter((l) => l.copy_return_pct != null);
  const bestCopy = copyable.length ? Math.max(...copyable.map((l) => l.copy_return_pct!)) : null;
  const activeNow = now ? all.filter((l) => now / 1000 - l.last_trade < 600).length : 0;

  return (
    <section className="flex flex-col gap-4">
      {/* Command bar */}
      <div className="rounded-2xl border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-x-8 gap-y-4 px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-xl bg-emerald/12 text-emerald">
              <Brain size={22} strokeWidth={1.75} />
            </span>
            <div>
              <h1 className="text-lg font-medium text-text">Smart Money</h1>
              <p className={`mt-0.5 flex items-center gap-1.5 text-xs ${failed ? "text-warning" : "text-emerald"}`}>
                <span className={`size-1.5 rounded-full ${failed ? "bg-warning" : "live-ring bg-emerald"}`} />
                {failed ? "Offline, retrying" : `Live · watching for ${watched}`}
              </p>
            </div>
          </div>
          <dl className="grid w-full grid-cols-3 gap-x-4 gap-y-3 sm:flex sm:w-auto sm:flex-1 sm:flex-wrap sm:items-center sm:gap-x-8">
            <Kpi label="Smart wallets" value={data ? String(all.length) : "—"} raw={all.length} />
            <Kpi label="Active, last 10 min" value={data ? String(activeNow) : "—"} />
            <Kpi label="Realised by them" value={data ? `+${sol(total)}` : "—"} raw={total} tone="text-positive" />
            <Kpi label="Average win rate" value={avgWin != null ? `${avgWin.toFixed(0)}%` : "—"} raw={avgWin} />
            <Kpi label="Best copy score" value={bestCopy != null ? `${bestCopy >= 0 ? "+" : "−"}${Math.abs(bestCopy).toFixed(1)}%` : "—"} tone={bestCopy != null && bestCopy > 0 ? "text-positive" : "text-text"} />
          </dl>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-5 py-2.5 text-xs text-text-2">
          <span>Real traders who keep taking profit on new Solana coins, picked automatically from on-chain trades.</span>
          <button type="button" onClick={() => setRulesOpen(!rulesOpen)} aria-expanded={rulesOpen} className="ml-auto flex items-center gap-1 text-text-2 hover:text-text">
            How wallets are picked
            <ChevronDown size={13} strokeWidth={1.75} className={`transition-transform ${rulesOpen ? "rotate-180" : ""}`} />
          </button>
        </div>
        {rulesOpen && (
          <div className="flex flex-wrap gap-1.5 border-t border-border px-5 py-3">
            {RULES.map((r) => (
              <span key={r} className="flex h-6 items-center gap-1 rounded-full border border-border px-2 text-[11px] text-text-2">
                <Check size={11} strokeWidth={1.75} className="text-positive" />
                {r}
              </span>
            ))}
          </div>
        )}
      </div>

      <div role="tablist" aria-label="Smart Money" className="flex gap-1 border-b border-border">
        {(
          [
            ["wallets", "Wallets", Brain, null],
            ["copy", "Copy trading", CopyIcon, running || null],
          ] as const
        ).map(([k, label, Icon, n]) => (
          <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)} className={`-mb-px flex h-10 items-center gap-2 border-b-2 px-3 text-sm transition-colors ${view === k ? "border-emerald text-text" : "border-transparent text-text-2 hover:text-text"}`}>
            <Icon size={15} strokeWidth={1.75} />
            {label}
            {n != null && <span className="rounded-full bg-emerald/15 px-1.5 font-mono text-[11px] text-emerald">{n}</span>}
          </button>
        ))}
      </div>

      {view === "copy" && <CopyHub leaders={all} />}

      {view === "wallets" && (
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        {/* The board */}
        <div className="min-w-0 overflow-hidden rounded-2xl border border-border bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div className="flex rounded-lg border border-border p-0.5" role="group" aria-label="Sort wallets">
              {SORTS.map(([k, label]) => (
                <button key={k} type="button" aria-pressed={sort === k} onClick={() => setSort(k)} className={`h-7 rounded-md px-3 text-xs transition-colors ${sort === k ? "bg-surface-3 text-text" : "text-muted hover:text-text"}`}>
                  {label}
                </button>
              ))}
            </div>
            <label className="flex h-8 w-full items-center gap-2 rounded-lg border border-border bg-bg px-2.5 sm:w-56">
              <Search size={13} strokeWidth={1.75} className="text-muted" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a wallet" aria-label="Find a wallet" className="min-w-0 flex-1 bg-transparent text-xs text-text outline-none placeholder:text-muted" />
            </label>
          </div>

          {!data ? (
            <p className="px-8 py-16 text-center text-sm text-muted">{failed ? "Gateway offline. Retrying" : "Loading"}</p>
          ) : all.length === 0 ? (
            <Scanning hours={hours} />
          ) : leaders.length === 0 ? (
            <p className="px-8 py-12 text-center text-sm text-muted">No wallet matches</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-230 text-sm whitespace-nowrap">
                <thead className="sticky top-0 z-10 bg-surface">
                  <tr className="h-9 border-b border-border text-left text-[11px] text-muted">
                    <th className="w-12 pl-4 font-normal">#</th>
                    <th className="font-normal">Wallet</th>
                    <th className="px-3 text-right font-normal">Realised</th>
                    <th className="w-44 px-3 font-normal">Win rate</th>
                    <th className="px-3 text-right font-normal">Avg hold</th>
                    <th className="px-3 text-right font-normal">Last trade</th>
                    <th className="px-3 text-right font-normal" title="What copying each trade 3 seconds late made, after 0.5% fees each way">
                      Copy score
                    </th>
                    <th className="px-3 text-right font-normal">SOL now</th>
                    <th className="pr-4" />
                  </tr>
                </thead>
                <tbody>
                  {leaders.map((l, i) => {
                    const rank = rankOf.get(l.wallet) ?? i + 1;
                    const recent = now > 0 && now / 1000 - l.last_trade < 120;
                    return (
                      <Fragment key={l.wallet}>
                        <tr onClick={() => toggle(l.wallet)} className={`row-in h-12 cursor-pointer border-b border-border hover:bg-surface-2 ${open === l.wallet ? "bg-surface-2" : ""}`}>
                          <td className="pl-4 font-mono text-xs">
                            <span className="flex flex-col leading-4">
                              <span className={rank <= 3 ? "text-emerald" : "text-muted"}>{rank}</span>
                              <Move by={moves.get(l.wallet)} />
                            </span>
                          </td>
                          <td>
                            <span className="flex items-center gap-2">
                              <WalletDot address={l.wallet} size={22} />
                              <WalletLink address={l.wallet} badges={false} />
                              {recent && <span className="size-1.5 rounded-full bg-emerald live-ring" title="Traded in the last 2 minutes" />}
                            </span>
                          </td>
                          <td className="px-3 text-right font-mono text-positive">
                            <Tick value={l.realized_sol}>+{sol(l.realized_sol)}</Tick>
                          </td>
                          <td className="px-3">
                            <WinBar rate={l.win_rate} wins={l.wins} coins={l.coins} />
                          </td>
                          <td className="px-3 text-right font-mono text-xs text-text-2">{hold(l.avg_hold_secs)}</td>
                          <td className={`px-3 text-right font-mono text-xs ${recent ? "text-emerald" : "text-text-2"}`}>{now ? `${formatAge(now / 1000 - l.last_trade)} ago` : "—"}</td>
                          <td className="px-3 text-right font-mono">
                            <CopyScore l={l} />
                          </td>
                          <td className="px-3 text-right font-mono text-xs text-text-2">{l.sol_balance != null ? sol(l.sol_balance) : "—"}</td>
                          <td className="pr-4 text-right">
                            <span className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                              <CopyButton leader={l} label={`Smart #${rank}`} />
                              <PortfolioLink wallet={l.wallet} />
                              <MonitorButton wallet={l.wallet} rank={rank} />
                              <TradesToggle open={open === l.wallet} count={tradesOf(l.wallet).length} onClick={() => toggle(l.wallet)} />
                            </span>
                          </td>
                        </tr>
                        {open === l.wallet && (
                          <tr className="border-b border-border bg-bg/40">
                            <td colSpan={9} className="p-0">
                              <div className="flex flex-wrap items-center gap-3 px-4 pt-3 text-xs text-text-2">
                                Holding now: <TopHoldings wallet={l.wallet} />
                              </div>
                              <LeaderDetail wallet={l.wallet} live={tradesOf(l.wallet)} now={now} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* What they do now */}
        <aside className="flex flex-col gap-4">
          <BuyingNow live={live} now={now} />
          <LiveFeed live={live} now={now} rankOf={rankOf} />
        </aside>
      </div>
      )}

      <p className="max-w-3xl text-xs leading-5 text-muted">
        Profit is realised on sells only, from trades Kixo decoded since it started watching. The copy score is what copying each trade 3 seconds late made after 0.5% fees each way: a wallet can win while its copiers lose. Past results do not predict future ones, and following a wallet is not a recommendation.
      </p>
    </section>
  );
}

type SortKey = "profit" | "copy" | "win" | "recent";
const SORTS: [SortKey, string][] = [
  ["profit", "Most profit"],
  ["copy", "Best to copy"],
  ["win", "Win rate"],
  ["recent", "Most recent"],
];

function Kpi({ label, value, raw, tone = "text-text" }: { label: string; value: string; raw?: number | null; tone?: string }) {
  return (
    <div className="min-w-24">
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className={`font-mono text-base tabular-nums whitespace-nowrap ${tone}`}>
        <Tick value={raw ?? null}>{value}</Tick>
      </dd>
    </div>
  );
}

/** The coins several smart wallets bought in the last 30 minutes, most wallets first. */
function BuyingNow({ live, now }: { live: LiveTrade[]; now: number }) {
  const since = now / 1000 - 1800;
  const by = new Map<string, { mint: string; symbol: string | null; wallets: Set<string>; sol: number; last: number }>();
  for (const t of live) {
    if (!t.trade.is_buy || t.trade.ts < since) continue;
    const e = by.get(t.mint) ?? { mint: t.mint, symbol: t.symbol, wallets: new Set<string>(), sol: 0, last: 0 };
    e.wallets.add(t.trade.wallet);
    e.sol += t.trade.sol;
    e.last = Math.max(e.last, t.trade.ts);
    by.set(t.mint, e);
  }
  const list = [...by.values()].sort((a, b) => b.wallets.size - a.wallets.size || b.sol - a.sol).slice(0, 8);
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="flex items-baseline justify-between border-b border-border px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-medium text-text">
          <Flame size={15} strokeWidth={1.75} className="text-emerald" />
          Smart money is buying
        </h2>
        <span className="text-[11px] text-muted">last 30 min</span>
      </div>
      {list.length === 0 ? (
        <p className="px-4 py-8 text-center text-xs text-muted">No buys by these wallets in the last 30 minutes</p>
      ) : (
        <ul className="divide-y divide-border">
          {list.map((c) => (
            <li key={c.mint} className="flex items-center gap-3 px-4 py-2.5">
              <Link href={tokenHref(c.mint)} className="min-w-0 flex-1">
                <span className="block truncate text-sm text-text hover:text-cyan">{c.symbol || `${c.mint.slice(0, 4)}…`}</span>
                <span className="font-mono text-[11px] text-muted">
                  {sol(c.sol)} bought · {formatAge(now / 1000 - c.last)} ago
                </span>
              </Link>
              <span className={`rounded-full px-2 py-0.5 font-mono text-xs ${c.wallets.size >= 2 ? "bg-emerald/15 text-emerald" : "bg-surface-3 text-text-2"}`} title="Smart wallets that bought it">
                {c.wallets.size} wallet{c.wallets.size === 1 ? "" : "s"}
              </span>
              <TradeLink mint={c.mint} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Every trade by the listed wallets as it happens. */
function LiveFeed({ live, now, rankOf }: { live: LiveTrade[]; now: number; rankOf: Map<string, number> }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="flex items-baseline justify-between border-b border-border px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-medium text-text">
          <Activity size={15} strokeWidth={1.75} className="text-text-2" />
          Live trades
        </h2>
        <span className="flex items-center gap-1.5 text-[11px] text-emerald">
          <span className="live-ring size-1.5 rounded-full bg-emerald" />
          live
        </span>
      </div>
      {live.length === 0 ? (
        <p className="px-4 py-8 text-center text-xs text-muted">Their trades show here as they happen</p>
      ) : (
        <ul className="max-h-[520px] divide-y divide-border overflow-y-auto">
          {live.slice(0, 40).map((t) => (
            <li key={t.trade.signature} className="row-in flex items-center gap-2.5 px-4 py-2 text-xs">
              <span className={`w-9 shrink-0 rounded px-1 text-center font-medium ${t.trade.is_buy ? "bg-positive/12 text-positive" : "bg-negative/12 text-negative"}`}>{t.trade.is_buy ? "Buy" : "Sell"}</span>
              <Link href={tokenHref(t.mint)} className="min-w-0 flex-1 truncate text-text hover:text-cyan">
                {t.symbol || `${t.mint.slice(0, 4)}…`}
              </Link>
              <span className="font-mono text-text-2">{sol(t.trade.sol)}</span>
              <span className="flex w-16 shrink-0 items-center justify-end gap-1 font-mono text-muted" title={t.trade.wallet}>
                <WalletDot address={t.trade.wallet} size={12} />#{rankOf.get(t.trade.wallet) ?? "?"}
              </span>
              <span className="w-10 shrink-0 text-right font-mono text-muted">{now ? formatAge(now / 1000 - t.trade.ts) : ""}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Wallets with a measured copy return first, best first; the rest by profit. */
function sortLeaders(list: Leader[], by: SortKey) {
  if (by === "profit") return list;
  if (by === "win") return [...list].sort((a, b) => b.win_rate - a.win_rate || b.coins - a.coins);
  if (by === "recent") return [...list].sort((a, b) => b.last_trade - a.last_trade);
  return [...list].sort((a, b) => (b.copy_return_pct ?? -Infinity) - (a.copy_return_pct ?? -Infinity) || b.realized_sol - a.realized_sol);
}

/** Return of a follower copying the wallet 3 s late; "Measuring" until one copied coin sold. */
function CopyScore({ l }: { l: Leader }) {
  if (l.copy_return_pct == null)
    return (
      <span className="text-xs text-muted" title="Shown once copying it was simulated on 3 coins">
        Measuring <span className="font-mono">{Math.min(l.copy_coins, 3)}/3</span>
      </span>
    );
  const v = l.copy_return_pct;
  return (
    <span className={v > 0 ? "text-positive" : v < 0 ? "text-negative" : "text-text-2"} title={`Copying it on ${l.copy_coins} coin${l.copy_coins === 1 ? "" : "s"}`}>
      {v >= 0 ? "+" : "−"}
      {Math.abs(v).toFixed(1)}%
    </span>
  );
}

/** Win rate as a bar: the share of coins it sold at a profit. */
function WinBar({
  rate,
  wins,
  coins,
}: {
  rate: number;
  wins: number;
  coins: number;
}) {
  return (
    <div
      className="flex items-center gap-2"
      title={`${wins} of ${coins} coins sold at a profit`}
    >
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3">
        <div
          className="grow-x h-full rounded-full bg-positive"
          style={{ width: `${Math.min(100, rate)}%` }}
        />
      </div>
      <span className="w-20 shrink-0 text-right font-mono text-xs text-text">
        {rate.toFixed(0)}%{" "}
        <span className="text-muted">
          {wins}/{coins}
        </span>
      </span>
    </div>
  );
}

/** Before anyone qualifies: how long Kixo has watched, against the time it takes. */
function Scanning({ hours }: { hours: number }) {
  const progress = Math.min(100, (hours / 2) * 100);
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-surface px-8 py-14 text-center">
      <span className="relative flex h-10 w-10 items-center justify-center rounded-full border border-border">
        <span className="live-ring absolute inset-0 rounded-full" />
        <Brain size={18} strokeWidth={1.5} className="text-muted" />
      </span>
      <p className="text-sm text-text">
        Watching every trade for wallets that keep winning
      </p>
      <p className="max-w-md text-xs text-muted">
        A wallet needs profit on 3 or more coins, at a human pace, to be listed.
        Most real traders show up within the first couple of hours
      </p>
      <div className="mt-1 h-1 w-64 overflow-hidden rounded-full bg-surface-3">
        <div
          className="h-full rounded-full bg-cyan transition-[width] duration-700"
          style={{ width: `${progress}%` }}
        />
      </div>
      <p className="font-mono text-[11px] text-muted">
        {hours >= 1 ? `${hours.toFixed(1)}h` : `${Math.round(hours * 60)}m`}{" "}
        watched
      </p>
    </div>
  );
}

/** Sends a smart wallet to the user's Wallet Monitor. */
function MonitorButton({ wallet, rank }: { wallet: string; rank: number }) {
  const m = useMonitor();
  const on = m.has(wallet);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (on) m.remove(wallet);
        else m.add(wallet, `Smart #${rank}`);
      }}
      aria-pressed={on}
      title={
        on
          ? "In your Wallet Monitor. Click to remove"
          : "Add to Wallet Monitor: alerts when this wallet buys or sells"
      }
      className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs transition-colors ${
        on
          ? "border-emerald/40 text-emerald"
          : "border-border text-text-2 hover:bg-surface-2 hover:text-text"
      }`}
    >
      {on ? (
        <Check size={13} strokeWidth={1.5} />
      ) : (
        <Plus size={13} strokeWidth={1.5} />
      )}
      {on ? "Monitoring" : "Monitor"}
    </button>
  );
}

/** Rank change per wallet since the previous refresh: positive = climbed. */
function useRankMoves(order: string[]) {
  const prev = useRef<Map<string, number>>(new Map());
  const [moves, setMoves] = useState<Map<string, number>>(new Map());
  const key = order.join(",");
  useEffect(() => {
    const next = new Map<string, number>();
    order.forEach((w, i) => {
      const was = prev.current.get(w);
      if (was != null && was !== i) next.set(w, was - i);
    });
    if (prev.current.size) setMoves(next);
    prev.current = new Map(order.map((w, i) => [w, i]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return moves;
}

type LiveTrade = { mint: string; symbol: string | null; trade: TradeRow };

/** Trades by the listed wallets as they happen (gateway /ws/wallets). */
function useLeaderTrades(wallets: string[]) {
  const key = wallets.slice().sort().join(",");
  const [trades, setTrades] = useState<LiveTrade[]>([]);
  useEffect(() => {
    if (!key) return;
    const ws = new WebSocket(
      `${GATEWAY_WS}/ws/wallets?w=${encodeURIComponent(key)}`,
    );
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === "history") setTrades(msg.trades.slice(0, 120));
      if (msg.type === "trade")
        setTrades((cur) =>
          [
            { mint: msg.mint, symbol: msg.symbol, trade: msg.trade },
            ...cur,
          ].slice(0, 120),
        );
    };
    return () => {
      if (ws.readyState === WebSocket.CONNECTING) ws.onopen = () => ws.close();
      else ws.close();
    };
  }, [key]);
  return key ? trades : [];
}

/** Opens the wallet in the Wallet Tracker panel. */
function PortfolioLink({ wallet }: { wallet: string }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        openWalletTracker(wallet);
      }}
      className="rounded-md border border-border px-1.5 py-0.5 text-[11px] text-text-2 transition-colors hover:bg-surface-3 hover:text-text"
    >
      Track
    </button>
  );
}
