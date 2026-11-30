"use client";

import { RowsSkeleton } from "@/components/ui/skeleton";
import { WalletLink } from "@/components/tracker/wallet-tracker";
import { useMemo, useState } from "react";
import { useFeatures } from "@/lib/features";
import { CoinGroupsContext, CoinLabelsContext, groupIndex, LABEL_ORDER, useCoinGroups, useCoinLabels, useSmartWallets, type CoinGroups, type CoinLabels, type WalletLabel } from "@/lib/labels";
import { Boxes, Users } from "lucide-react";
import { CopyAddress } from "@/components/token/token-bits";
import { amount, positionPnl, sol, usd, type Position, type TradeRow, type Wallets } from "@/lib/gateway";
import { formatAge } from "@/components/radar/use-radar-feed";
import { useWallets, type BookState } from "./use-token-book";

const TABS = [
  { key: "trades", label: "Trades" },
  { key: "holders", label: "Holders" },
  { key: "traders", label: "Traders" },
  { key: "dev", label: "Dev" },
  { key: "snipers", label: "Early buyers" },
  { key: "whales", label: "Whales" },
  { key: "positions", label: "Positions" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

/** Lower panel of the trade page. All data comes from our own pump.fun decoder. */
export function Activity({
  mint,
  book,
  solUsd,
  now,
  creator,
  supply,
  tapeShown = false,
}: {
  /** The live trades column is on screen: its trades and whales are not repeated here. */
  tapeShown?: boolean;
  mint: string;
  book: BookState;
  solUsd: number | null;
  now: number;
  creator: string | null;
  /** Token supply, to show market cap for DEX trades. */
  supply: number | null;
}) {
  const [picked, setTab] = useState<TabKey>("trades");
  const tabs = tapeShown ? TABS.filter((t) => t.key !== "trades" && t.key !== "whales") : TABS;
  const tab: TabKey = tabs.some((t) => t.key === picked) ? picked : tabs[0].key;
  // Who to show in the trades, holders and top traders lists.
  const [who, setWho] = useState<WalletLabel | "all">("all");
  const labels = useCoinLabels(mint);
  const groups = useCoinGroups(mint);
  const groupMap = useMemo(() => groupIndex(groups), [groups]);
  const smart = useSmartWallets();
  const labelsOf = (wallet: string, flags: (WalletLabel | false | undefined)[]) => {
    const all = new Set<WalletLabel>(labels[wallet] ?? []);
    if (smart.has(wallet)) all.add("smart");
    for (const f of flags) if (f) all.add(f);
    return all;
  };
  const tradeShown = (t: TradeRow) => who === "all" || labelsOf(t.wallet, [t.dev && "dev", t.sniper && "sniper", t.whale && "whale", t.bundler && "bundler"]).has(who);
  const walletShown = (p: Position) => who === "all" || labelsOf(p.wallet, [p.dev && "dev", p.sniper && "sniper", p.bundler && "bundler", p.big_buyer && "whale"]).has(who);
  const labelsOn = useFeatures().wallet_labels;
  // Bundlers and snipers are found at launch: only for coins Kixo watched from their
  // first trade (a bonding curve it decoded, or any launch label already found).
  const seenLaunch = (book.status === "live" && book.source === "curve") || Object.values(labels).some((ls) => ls.includes("bundler") || ls.includes("sniper") || ls.includes("dev"));
  const filterable = labelsOn && (tab === "trades" || tab === "holders" || tab === "traders");
  const [focus, setFocus] = useState<string | null>(null);
  // Loaded as soon as the coin is open (real top holders come from chain, even for a
  // pool Kixo does not decode); polled faster while a wallet tab is shown.
  const walletTab = tab !== "trades" && tab !== "whales";
  const wallets = useWallets(mint, book.status === "live" || book.status === "dex", tab === "positions" ? focus : null, walletTab);
  // DEX trades (tokens outside our decoder) in the same row shape, priced in SOL.
  const trades: TradeRow[] =
    book.status === "live"
      ? book.trades
      : book.status === "dex" && solUsd
        ? book.history.trades.map((t) => ({
            signature: t.signature,
            ts: t.ts,
            wallet: t.wallet,
            is_buy: t.is_buy,
            sol: t.usd / solUsd,
            tokens: t.tokens,
            price_sol: t.price_usd / solUsd,
            mc_sol: supply ? (t.price_usd * supply) / solUsd : 0,
            whale: t.usd / solUsd >= 5,
            dev: false,
            sniper: false,
          }))
        : [];
  // Whales are kept apart by the gateway, so old ones stay after newer trades push
  // them out of the latest list.
  const whales: TradeRow[] = book.status === "live" ? book.whales : trades.filter((t) => t.whale);

  const count: Partial<Record<TabKey, number>> = {
    trades: trades.length,
    holders: wallets?.holder_count,
    traders: wallets?.trader_stats?.traders,
    snipers: wallets?.snipers.length,
    whales: whales.length,
  };

  return (
    <CoinLabelsContext.Provider value={labels}>
    <CoinGroupsContext.Provider value={groupMap}>
    {/* On wide screens it fills the column down to the end of the side panel. */}
    <section data-tour="trade-activity" className="flex min-h-[360px] flex-col lg:flex-1">
      <GroupsSummary g={groups} />
      <div role="tablist" className="no-scrollbar flex h-9 items-center gap-0.5 overflow-x-auto border-b border-border px-1.5">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-emerald ${
              tab === t.key ? "bg-surface-3 text-text" : "text-text-2 hover:text-text"
            }`}
          >
            {t.label}
            {count[t.key] != null && <span className="font-mono text-[11px] text-muted">{count[t.key]}</span>}
          </button>
        ))}
      </div>
      {filterable && book.status !== "loading" && <WhoFilter who={who} setWho={setWho} labels={labels} smart={smart} />}

      {book.status === "loading" ? (
        <RowsSkeleton rows={8} cols={6} height="h-8" />
      ) : book.status === "dex" && tab === "holders" && wallets?.holders.length ? (
        <div className="relative h-[520px] lg:h-auto lg:min-h-[420px] lg:flex-1">
          <div className="absolute inset-0 overflow-y-auto">
            <WalletTable rows={wallets.holders.filter(walletShown)} solUsd={solUsd} now={now} kind="holders" empty="None of the top holders have this label" />
          </div>
        </div>
      ) : book.status === "dex" && tab !== "trades" && tab !== "whales" ? (
        <Empty>
          Holders, top traders, dev and early buyers load once this coin&apos;s live pool is connected. Showing its recent pool trades
          for now
        </Empty>
      ) : book.status === "untracked" ? (
        book.empty ? (
          <Empty>No trades or holders found for this coin yet. They show here as soon as it trades</Empty>
        ) : (
          <RowsSkeleton rows={8} cols={6} height="h-8" label="Finding this coin's trading pool" />
        )
      ) : (
        <div className="relative h-[520px] lg:h-auto lg:min-h-[420px] lg:flex-1">
        <div className="absolute inset-0 overflow-y-auto">
          {tab === "trades" &&
            (who !== "all" && !trades.some(tradeShown) ? (
              <LabelEmpty who={who} labels={labels} smart={smart} seenLaunch={seenLaunch} />
            ) : (
              <TradeTable trades={trades.filter(tradeShown)} solUsd={solUsd} now={now} />
            ))}
          {tab === "whales" && <TradeTable trades={whales} solUsd={solUsd} now={now} empty="No buys or sells of 5 SOL or more yet" />}
          {tab === "holders" && <WalletTable rows={wallets?.holders.filter(walletShown)} solUsd={solUsd} now={now} kind="holders" empty={who === "all" ? undefined : "None of the top holders have this label"} />}
          {tab === "traders" && <TradersTab wallets={wallets} shown={walletShown} solUsd={solUsd} now={now} filtered={who !== "all"} />}
          {tab === "snipers" && <WalletTable rows={wallets?.snipers} solUsd={solUsd} now={now} kind="traders" empty="No wallet bought in the first 3 seconds" />}
          {tab === "dev" && (
            <>
              <WalletTable rows={wallets ? (wallets.dev ? [wallets.dev] : []) : undefined} solUsd={solUsd} now={now} kind="traders" empty="The dev has not traded since launch" />
              <TradeTable trades={trades.filter((t) => t.dev)} solUsd={solUsd} now={now} empty="No dev trades in recent history" />
              {creator && (
                <p className="border-t border-border px-4 py-3 text-xs text-muted">
                  <span className="flex items-center gap-2">
                    Creator wallet
                    <WalletLink address={creator} extra={["dev"]} />
                  </span>
                </p>
              )}
            </>
          )}
          {tab === "positions" && <Positions focus={focus} setFocus={setFocus} position={wallets?.focus ?? null} loaded={wallets != null} solUsd={solUsd} now={now} />}
        </div>
        </div>
      )}
    </section>
    </CoinGroupsContext.Provider>
    </CoinLabelsContext.Provider>
  );
}

/** One line over the lists: the coin's bundles and clusters and what they still hold. */
function GroupsSummary({ g }: { g: CoinGroups }) {
  const sum = (xs: { hold_pct: number }[]) => Math.round(xs.reduce((a, x) => a + x.hold_pct, 0) * 10) / 10;
  const devCluster = g.clusters.find((c) => c.dev);
  if (!g.bundles.length && !g.clusters.length && !g.scanning) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-border px-4 py-2 text-xs">
      <span className="flex items-center gap-1.5 text-text-2">
        <Boxes size={14} strokeWidth={1.5} className={g.bundles.length ? "text-negative" : "text-muted"} />
        {g.bundles.length ? (
          <>
            {g.bundles.length} {g.bundles.length === 1 ? "bundle" : "bundles"}, {g.bundles.reduce((a, b) => a + b.size, 0)} wallets
            <span className={`font-mono ${sum(g.bundles) >= 10 ? "text-negative" : "text-text"}`}>{sum(g.bundles)}% held</span>
          </>
        ) : (
          "No bundles"
        )}
      </span>
      <span className="flex items-center gap-1.5 text-text-2">
        <Users size={14} strokeWidth={1.5} className={devCluster ? "text-negative" : g.clusters.length ? "text-warning" : "text-muted"} />
        {g.clusters.length ? (
          <>
            {g.clusters.length} {g.clusters.length === 1 ? "cluster" : "clusters"} funded by one wallet{devCluster ? ", one with the dev" : ""}
            <span className={`font-mono ${sum(g.clusters) >= 10 ? "text-negative" : "text-text"}`}>{sum(g.clusters)}% held</span>
          </>
        ) : g.scanning ? (
          "Checking who funded the early wallets"
        ) : (
          "No clusters"
        )}
      </span>
      {g.scanning && g.of ? <span className="font-mono text-muted">{g.checked ?? 0}/{g.of} checked</span> : null}
    </div>
  );
}

const WHO_TEXT: Record<WalletLabel, string> = { dev: "Dev", smart: "Smart money", whale: "Whales", bundler: "Bundlers", sniper: "Snipers" };

/** A label filter with no trades in the recent list: the labelled wallets Kixo knows
 *  (each with Track), or why there are none for this coin. */
function LabelEmpty({ who, labels, smart, seenLaunch }: { who: WalletLabel; labels: CoinLabels; smart: Set<string>; seenLaunch: boolean }) {
  const wallets = Object.entries(labels)
    .filter(([w, ls]) => (who === "smart" ? smart.has(w) : ls.includes(who)))
    .map(([w]) => w);
  if (wallets.length > 0)
    return (
      <div className="px-4 py-5">
        <p className="text-xs text-text-2">
          {wallets.length} {WHO_TEXT[who].toLowerCase()} {wallets.length === 1 ? "wallet" : "wallets"} on this coin. None of them is in the latest trades
        </p>
        <ul className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
          {wallets.slice(0, 30).map((w) => (
            <li key={w} className="flex h-8 items-center rounded-md border border-border px-3 font-mono text-xs">
              <WalletLink address={w} />
            </li>
          ))}
        </ul>
      </div>
    );
  const reason: Record<WalletLabel, string> = {
    bundler: seenLaunch ? "No bundled buys: no group of 3 or more wallets bought in the same block at launch" : "Kixo did not watch this coin launch, so its bundlers are not known. Coins found on Sol Radar are watched from their first trade",
    sniper: seenLaunch ? "No wallet bought in the first seconds after launch" : "Kixo did not watch this coin launch, so its snipers are not known. Coins found on Sol Radar are watched from their first trade",
    dev: "The dev has not traded in the latest trades",
    whale: "No buy of 5 SOL or more, or 1% of the supply, in the latest trades",
    smart: "No Smart Money wallet has traded this coin in the latest trades",
  };
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <p className="text-sm text-text">No {WHO_TEXT[who].toLowerCase()} here</p>
      <p className="max-w-md text-xs leading-5 text-muted">{reason[who]}</p>
    </div>
  );
}

/** Show only wallets with one label: the dev, smart money, whales, bundlers or snipers. */
function WhoFilter({ who, setWho, labels, smart }: { who: WalletLabel | "all"; setWho: (w: WalletLabel | "all") => void; labels: CoinLabels; smart: Set<string> }) {
  const count = (l: WalletLabel) => (l === "smart" ? Object.keys(labels).filter((w) => smart.has(w)).length : Object.values(labels).filter((ls) => ls.includes(l)).length);
  return (
    <div role="group" aria-label="Show wallets" className="no-scrollbar flex h-10 items-center gap-1 overflow-x-auto border-b border-border px-3">
      <span className="mr-1 shrink-0 text-xs text-muted">Show</span>
      {(["all", ...LABEL_ORDER] as const).map((k) => {
        const n = k === "all" ? null : count(k);
        return (
          <button
            key={k}
            type="button"
            aria-pressed={who === k}
            onClick={() => setWho(k)}
            className={`flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs transition-colors ${who === k ? "bg-surface-3 text-text" : "text-text-2 hover:bg-surface-2 hover:text-text"}`}
          >
            {k === "all" ? "All" : WHO_TEXT[k]}
            {n != null && n > 0 && <span className="font-mono text-[10px] text-muted">{n}</span>}
          </button>
        );
      })}
    </div>
  );
}

function TradeTable({ trades, solUsd, now, empty = "No trades yet" }: { trades: TradeRow[]; solUsd: number | null; now: number; empty?: string }) {
  if (!trades.length) return <Empty>{empty}</Empty>;
  return (
    <table className="w-full min-w-160 text-xs">
      <thead className="sticky top-0 bg-surface">
        <tr className="h-9 border-b border-border text-left text-muted">
          <th className="pl-4 font-normal">Age</th>
          <th className="font-normal">Type</th>
          <th className="text-right font-normal">MC</th>
          <th className="text-right font-normal">Amount</th>
          <th className="text-right font-normal">Total</th>
          <th className="pl-6 font-normal">Wallet</th>
          <th className="pr-4 text-right font-normal">Tx</th>
        </tr>
      </thead>
      <tbody className="font-mono">
        {trades.map((t) => (
          <tr
            key={t.signature + t.wallet + t.ts}
            className={`h-9 border-b border-border last:border-0 hover:bg-surface-2 ${now / 1000 - t.ts < 4 ? (t.is_buy ? "tick-up" : "tick-down") : ""}`}
          >
            <td className="pl-4 text-muted">{formatAge(now / 1000 - t.ts)}</td>
            <td className={t.is_buy ? "text-positive" : "text-negative"}>{t.is_buy ? "Buy" : "Sell"}</td>
            <td className="text-right text-text-2">{solUsd ? usd(t.mc_sol * solUsd) : sol(t.mc_sol)}</td>
            <td className="text-right text-text-2">{amount(t.tokens)}</td>
            <td className={`text-right ${t.is_buy ? "text-positive" : "text-negative"}`}>
              {solUsd ? usd(t.sol * solUsd) : sol(t.sol)}
              <span className="ml-1.5 text-muted">{t.sol >= 0.01 ? t.sol.toFixed(2) : t.sol.toFixed(4)}</span>
            </td>
            <td className="pl-6">
              <WalletCell wallet={t.wallet} flags={[t.dev && "dev", t.sniper && "sniper", t.whale && "whale", t.bundler && "bundler"]} />
            </td>
            <td className="pr-4 text-right">
              <span className="inline-flex justify-end">
                <CopyAddress value={t.signature} title="Copy transaction signature" className="text-muted" />
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function WalletTable({
  rows,
  solUsd,
  now,
  kind,
  empty = "No wallets yet",
  ranked = false,
}: {
  rows: Position[] | undefined;
  solUsd: number | null;
  now: number;
  kind: "holders" | "traders";
  empty?: string;
  /** Mark the first three as 1st, 2nd and 3rd. */
  ranked?: boolean;
}) {
  if (!rows) return <Empty>Loading</Empty>;
  if (!rows.length) return <Empty>{empty}</Empty>;
  const money = (v: number) => (solUsd ? usd(v * solUsd) : sol(v));
  return (
    <table className="w-full min-w-170 text-xs">
      <thead className="sticky top-0 bg-surface">
        <tr className="h-9 border-b border-border text-left text-muted">
          <th className="w-10 pl-4 font-normal">#</th>
          <th className="font-normal">Wallet</th>
          <th className="text-right font-normal">Bought</th>
          <th className="text-right font-normal">Sold</th>
          <th className="text-right font-normal">PnL</th>
          {kind === "traders" && <th className="text-right font-normal">ROI</th>}
          <th className="text-right font-normal">Holding</th>
          <th className="text-right font-normal">{kind === "holders" ? "Share" : "Value"}</th>
          <th className="pr-4 text-right font-normal">Last</th>
        </tr>
      </thead>
      <tbody className="font-mono">
        {rows.map((p, i) => {
          const pnl = positionPnl(p);
          // A holder read from chain whose trades Kixo has not seen: no buys or sells to show.
          const seen = p.buys + p.sells > 0;
          return (
            <tr key={p.wallet} className="h-9 border-b border-border last:border-0 hover:bg-surface-2">
              <td className="pl-4 text-muted">{ranked && i < 3 && pnl > 0 ? <span className="text-emerald">{["1st", "2nd", "3rd"][i]}</span> : i + 1}</td>
              <td>
                <span className="flex items-center gap-2">
                  <WalletCell wallet={p.wallet} flags={[p.dev && "dev", p.sniper && "sniper", p.bundler && "bundler", p.big_buyer && "whale"]} />
                  {p.liquidity && (
                    <span className="font-sans text-[11px] text-muted" title="Held by a pool, bonding curve or vault: liquidity, not a person">
                      Pool
                    </span>
                  )}
                </span>
              </td>
              {!seen ? (
                <td colSpan={kind === "traders" ? 4 : 3} className="text-right font-sans text-muted" title="Its trades happened before Kixo was following this coin">
                  {p.liquidity ? "" : "No trades seen"}
                </td>
              ) : (
              <>
              <td className="text-right text-positive">
                {money(p.bought_sol)}
                <span className="ml-1.5 text-muted">{p.buys}</span>
              </td>
              <td className="text-right text-negative">
                {money(p.sold_sol)}
                <span className="ml-1.5 text-muted">{p.sells}</span>
              </td>
              <td className={`text-right ${pnl > 0 ? "text-positive" : pnl < 0 ? "text-negative" : "text-text-2"}`}>
                {pnl > 0 ? "+" : pnl < 0 ? "−" : ""}
                {money(Math.abs(pnl))}
              </td>
              {kind === "traders" && (
                <td className={`text-right ${pnl > 0 ? "text-positive" : pnl < 0 ? "text-negative" : "text-text-2"}`}>
                  {p.bought_sol > 0 ? `${pnl > 0 ? "+" : pnl < 0 ? "−" : ""}${Math.abs((pnl / p.bought_sol) * 100).toFixed(Math.abs(pnl / p.bought_sol) >= 10 ? 0 : 1)}%` : "—"}
                </td>
              )}
              </>
              )}
              <td className="text-right text-text-2">{p.balance > 0 ? amount(p.balance) : seen ? "Sold all" : "0"}</td>
              <td className="text-right text-text-2">{kind === "holders" ? `${p.pct.toFixed(2)}%` : money(p.value_sol)}</td>
              <td className="pr-4 text-right text-muted">{p.last_ts > 0 ? formatAge(now / 1000 - p.last_ts) : "—"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

type TraderSort = "profit" | "bought" | "sold";

/** Everyone who traded the coin: what each bought, sold and made, ranked three ways,
 *  with the whole coin summed on top. */
function TradersTab({ wallets, shown, solUsd, now, filtered }: { wallets: Wallets | null | undefined; shown: (p: Position) => boolean; solUsd: number | null; now: number; filtered: boolean }) {
  const [sort, setSort] = useState<TraderSort>("profit");
  const money = (v: number) => (solUsd ? usd(v * solUsd) : sol(v));
  const st = wallets?.trader_stats;
  const list = !wallets ? undefined : sort === "bought" ? (wallets.top_buyers ?? wallets.top_traders) : sort === "sold" ? (wallets.top_sellers ?? wallets.top_traders) : wallets.top_traders;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2.5">
        {st ? (
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs">
            <div className="flex gap-1.5">
              <dt className="text-muted">Traders</dt>
              <dd className="font-mono text-text">{st.traders.toLocaleString()}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt className="text-muted">In profit</dt>
              <dd className="font-mono text-positive">
                {st.in_profit.toLocaleString()}
                <span className="ml-1 text-muted">{st.traders ? `${Math.round((st.in_profit / st.traders) * 100)}%` : ""}</span>
              </dd>
            </div>
            <div className="flex gap-1.5">
              <dt className="text-muted">Bought</dt>
              <dd className="font-mono text-positive">{money(st.bought_sol)}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt className="text-muted">Sold</dt>
              <dd className="font-mono text-negative">{money(st.sold_sol)}</dd>
            </div>
            {st.best_pnl_sol > 0 && (
              <div className="flex gap-1.5">
                <dt className="text-muted">Best result</dt>
                <dd className="font-mono text-positive">+{money(st.best_pnl_sol)}</dd>
              </div>
            )}
          </dl>
        ) : (
          <span />
        )}
        <div role="group" aria-label="Sort traders" className="flex gap-1">
          {(
            [
              ["profit", "Top profit"],
              ["bought", "Biggest buyers"],
              ["sold", "Biggest sellers"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={sort === k}
              onClick={() => setSort(k)}
              className={`h-7 rounded-md px-2 text-xs transition-colors ${sort === k ? "bg-surface-3 text-text" : "text-text-2 hover:bg-surface-2 hover:text-text"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <WalletTable rows={list?.filter(shown)} solUsd={solUsd} now={now} kind="traders" ranked={sort === "profit"} empty={filtered ? "None of these traders have this label" : "No trades yet"} />
    </>
  );
}

/** Look up any wallet's position. Becomes "your position" once wallet connect exists. */
function Positions({
  focus,
  setFocus,
  position,
  loaded,
  solUsd,
  now,
}: {
  focus: string | null;
  setFocus: (w: string | null) => void;
  position: Position | null;
  loaded: boolean;
  solUsd: number | null;
  now: number;
}) {
  const [draft, setDraft] = useState(focus ?? "");
  const valid = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(draft.trim());
  return (
    <div>
      <form
        className="flex flex-wrap items-center gap-2 border-b border-border p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) setFocus(draft.trim());
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Wallet address"
          spellCheck={false}
          className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-bg px-3 font-mono text-xs text-text outline-none placeholder:text-muted focus:border-emerald/50"
        />
        <button
          type="submit"
          disabled={!valid}
          className="h-9 rounded-lg bg-surface-3 px-4 text-sm text-text transition-colors hover:bg-surface-2 disabled:cursor-not-allowed disabled:text-muted"
        >
          Show position
        </button>
      </form>
      {!focus ? (
        <Empty>Paste any wallet to see its position in this token. Your own wallet shows here after wallet connect</Empty>
      ) : !loaded ? (
        <Empty>Loading</Empty>
      ) : position ? (
        <WalletTable rows={[position]} solUsd={solUsd} now={now} kind="traders" />
      ) : (
        <Empty>This wallet has not traded this token since we started tracking it</Empty>
      )}
    </div>
  );
}

/** A wallet with every label it has in this coin (and Smart Money), and Track. */
function WalletCell({ wallet, flags }: { wallet: string; flags: (WalletLabel | false | undefined)[] }) {
  return wallet ? (
    <WalletLink address={wallet} extra={flags} />
  ) : (
    // LaunchLab curves do not log the trader.
    <span className="text-muted" title="Not recorded for this coin">—</span>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-10 text-center text-sm text-muted">{children}</p>;
}
