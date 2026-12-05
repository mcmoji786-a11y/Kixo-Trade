"use client";
/* The demo account as a portfolio: what it is worth and how it got there (the account
   value curve is the one big chart), where the money sits, which coins and which tools
   made or lost it, the open positions at live prices, the week, the calendar, and every
   trade grouped by day. */
import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowDownRight, ArrowUpRight, Award, Banknote, Bot, CircleDollarSign, Crosshair, Flame, History, Image as ImageIcon, Loader2, PieChart, Receipt, RotateCcw, Target, TrendingDown, Trophy, Wallet } from "lucide-react";
import { orderError, resetDemo, useDemo, type DemoTrade } from "@/lib/demo";
import { pushToast } from "@/lib/toast";
import { useFeatures } from "@/lib/features";
import { TokenLogo } from "@/components/token/token-bits";
import { ReplayButton } from "@/components/replay/replay-button";
import { demoMarks, openReplay, positionOf } from "@/lib/replay";
import { ShareCard, type ShareTrade } from "./share-card";
import { Achievements, PnlCalendar, WeekRecap } from "./progress-panels";
import { compact, money, signed, tinyPrice } from "@/components/trade/trade-panel";
import { Allocation, EquityChart, RankedBars, WinBar, equityPoints, useCoinImages, type Range } from "./portfolio-visuals";

type Filter = "all" | "buys" | "sells" | "wins" | "losses";

export function DemoPortfolio() {
  const { account, trades, error } = useDemo();
  const [allRounds, setAllRounds] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState<ShareTrade | null>(null);
  const [range, setRange] = useState<Range>("all");
  const [filter, setFilter] = useState<Filter>("all");
  const features = useFeatures();
  const shareOn = features.share_cards;
  const closeShare = useCallback(() => setSharing(null), []);
  const mints = useMemo(() => [...new Set([...(account?.positions.map((p) => p.mint) ?? []), ...(trades ?? []).slice(0, 60).map((t) => t.mint)])], [account, trades]);
  const image = useCoinImages(mints);

  if (!account) {
    return (
      <div className="flex flex-col gap-6">
        <Title />
        <p className="rounded-2xl border border-border bg-surface px-5 py-8 text-sm text-text-2">{error ? orderError(new Error(error)) : "Loading your demo account…"}</p>
      </div>
    );
  }

  const round = (trades ?? []).filter((t) => t.round === account.round);
  const sells = round.filter((t) => t.side === "sell" && t.realized_usd != null);
  const realized = sells.reduce((a, t) => a + (t.realized_usd ?? 0), 0);
  const wins = sells.filter((t) => (t.realized_usd ?? 0) > 0).length;
  const unrealized = account.positions.reduce((a, p) => a + (p.value_usd != null ? p.value_usd - p.cost_usd : 0), 0);
  const inCoins = account.positions.reduce((a, p) => a + (p.value_usd ?? 0), 0);
  const total = account.equity_usd - account.start_usd;
  const pct = (total / account.start_usd) * 100;
  const fees = round.reduce((a, t) => a + t.fee_usd, 0);
  const volume = round.reduce((a, t) => a + t.usd, 0);
  const best = sells.reduce<DemoTrade | null>((b, t) => (!b || (t.realized_usd ?? 0) > (b.realized_usd ?? 0) ? t : b), null);
  const worst = sells.reduce<DemoTrade | null>((b, t) => (!b || (t.realized_usd ?? 0) < (b.realized_usd ?? 0) ? t : b), null);
  const sniperSells = sells.filter((t) => t.source === "sniper");
  const sniperPnl = sniperSells.reduce((a, t) => a + (t.realized_usd ?? 0), 0);
  const shown = (allRounds ? trades ?? [] : round).filter((t) => (filter === "all" ? true : filter === "buys" ? t.side === "buy" : filter === "sells" ? t.side === "sell" : filter === "wins" ? (t.realized_usd ?? 0) > 0 : (t.realized_usd ?? 0) < 0));
  const opened = openedAt(trades ?? []);
  const points = equityPoints(account, round);

  // Profit taken per coin and per tool, this round.
  const byCoin = new Map<string, { mint: string; symbol: string; v: number; n: number }>();
  const bySource = new Map<string, { v: number; n: number }>();
  for (const s of sells) {
    const c = byCoin.get(s.mint) ?? { mint: s.mint, symbol: s.symbol, v: 0, n: 0 };
    c.v += s.realized_usd ?? 0;
    c.n += 1;
    byCoin.set(s.mint, c);
    const src = SOURCE[s.source] ?? "You";
    const b = bySource.get(src) ?? { v: 0, n: 0 };
    b.v += s.realized_usd ?? 0;
    b.n += 1;
    bySource.set(src, b);
  }
  const coins = [...byCoin.values()].sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 7);
  const sources = [...bySource.entries()].sort((a, b) => b[1].v - a[1].v);

  async function reset() {
    setBusy(true);
    try {
      await resetDemo();
      pushToast({ tone: "info", title: "Demo account reset", body: `Back to ${money(account!.start_usd)}. Past trades are kept` });
    } catch (e) {
      pushToast({ tone: "bad", title: "Reset failed", body: orderError(e) });
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <Title round={account.round} />
        {confirm ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-text-2">Close all positions and start again at {money(account.start_usd)}?</span>
            <button type="button" onClick={reset} disabled={busy} className="flex h-9 items-center gap-2 rounded-lg bg-warning px-3 font-medium text-bg disabled:opacity-60">
              {busy && <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />}
              Reset
            </button>
            <button type="button" onClick={() => setConfirm(false)} className="h-9 rounded-lg border border-border px-3 text-text-2 hover:text-text">
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirm(true)} className="flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-sm text-text-2 transition-colors hover:bg-surface-2 hover:text-text">
            <RotateCcw size={14} strokeWidth={1.5} />
            Reset account
          </button>
        )}
      </header>

      {/* The account and its curve */}
      <section className="grid overflow-hidden rounded-2xl border border-border bg-surface lg:grid-cols-[340px_minmax(0,1fr)]">
        <div className="flex flex-col gap-5 border-b border-border p-6 lg:border-r lg:border-b-0">
          <div>
            <p className="flex items-center gap-2 text-sm text-text-2">
              <Wallet size={16} strokeWidth={1.75} /> Account value
            </p>
            <p className="mt-2 font-mono text-4xl font-medium text-text tabular-nums">{money(account.equity_usd)}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-mono text-sm tabular-nums ${total >= 0 ? "bg-positive/12 text-positive" : "bg-negative/12 text-negative"}`}>
                {total >= 0 ? <ArrowUpRight size={14} strokeWidth={2} /> : <ArrowDownRight size={14} strokeWidth={2} />}
                {signed(total)} · {pct >= 0 ? "+" : ""}
                {pct.toFixed(2)}%
              </span>
              <span className="text-xs text-muted">since {money(account.start_usd)}</span>
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-4 border-t border-border pt-5">
            <Line icon={<Banknote size={15} strokeWidth={1.75} />} k="Cash" v={money(account.cash_usd)} />
            <Line icon={<PieChart size={15} strokeWidth={1.75} />} k="In coins" v={money(inCoins)} sub={`${account.positions.length} open`} />
            <Line icon={<CircleDollarSign size={15} strokeWidth={1.75} />} k="Realized" v={signed(realized)} tone={realized} sub={`${sells.length} closed`} />
            <Line icon={<Flame size={15} strokeWidth={1.75} />} k="Unrealized" v={signed(unrealized)} tone={unrealized} sub="open now" />
          </dl>
        </div>
        <div className="flex min-w-0 flex-col p-5">
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-medium text-text">Account value</h2>
            <span className="text-xs text-muted">after every closed trade, and now</span>
            <div className="ml-auto flex rounded-lg border border-border p-0.5" role="group" aria-label="Range">
              {(["1d", "7d", "30d", "all"] as const).map((r) => (
                <button key={r} type="button" onClick={() => setRange(r)} aria-pressed={range === r} className={`h-7 rounded-md px-2.5 font-mono text-xs uppercase transition-colors ${range === r ? "bg-surface-3 text-text" : "text-text-2 hover:text-text"}`}>
                  {r === "all" ? "All" : r}
                </button>
              ))}
            </div>
          </div>
          <div key={range} className="fade-up">
            <EquityChart points={points} start={account.start_usd} range={range} />
          </div>
          <p className="mt-1 text-[11px] text-muted">Dashed line: where this round started. Hover the chart for each trade</p>
        </div>
      </section>

      {/* Key figures */}
      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile icon={<Target size={16} strokeWidth={1.75} />} k="Win rate" v={sells.length ? `${Math.round((wins / sells.length) * 100)}%` : "—"} sub={`${wins} wins of ${sells.length}`}>
          <div className="mt-3">
            <WinBar wins={wins} losses={sells.length - wins} />
          </div>
        </Tile>
        <Tile icon={<History size={16} strokeWidth={1.75} />} k="Volume" v={money(volume)} sub={`${round.length} trades`} />
        <Tile icon={<Receipt size={16} strokeWidth={1.75} />} k="Fees paid" v={money(fees)} sub={volume ? `${((fees / volume) * 100).toFixed(2)}% of volume` : undefined} />
        <Tile icon={<Trophy size={16} strokeWidth={1.75} />} k="Best trade" v={best?.realized_usd != null ? signed(best.realized_usd) : "—"} tone={best?.realized_usd ?? 0} sub={best?.symbol} />
        <Tile icon={<TrendingDown size={16} strokeWidth={1.75} />} k="Worst trade" v={worst?.realized_usd != null ? signed(worst.realized_usd) : "—"} tone={worst?.realized_usd ?? 0} sub={worst?.symbol} />
        <Tile icon={<Crosshair size={16} strokeWidth={1.75} />} k="Sniper" v={sniperSells.length ? signed(sniperPnl) : "—"} tone={sniperPnl} sub={`${sniperSells.length} closed`} />
      </section>

      {/* Where it sits and where it came from */}
      <section className="grid gap-4 lg:grid-cols-3">
        <Panel icon={<PieChart size={16} strokeWidth={1.75} />} title="Where your money is">
          <Allocation account={account} />
        </Panel>
        <Panel icon={<CircleDollarSign size={16} strokeWidth={1.75} />} title="Profit by coin" note="this round">
          <RankedBars
            empty="No closed trades yet"
            rows={coins.map((c) => ({
              key: c.mint,
              v: c.v,
              sub: `${c.n} sell${c.n === 1 ? "" : "s"}`,
              label: (
                <Link href={`/token/${c.mint}`} className="flex min-w-0 items-center gap-2 text-text hover:underline">
                  <TokenLogo src={image(c.mint)} symbol={c.symbol} size={20} />
                  <span className="truncate">{c.symbol || c.mint.slice(0, 4)}</span>
                </Link>
              ),
            }))}
          />
        </Panel>
        <Panel icon={<Bot size={16} strokeWidth={1.75} />} title="Who placed it" note="you or your tools">
          <RankedBars empty="No closed trades yet" rows={sources.map(([name, s]) => ({ key: name, v: s.v, sub: `${s.n} sell${s.n === 1 ? "" : "s"}`, label: <span className="truncate text-text">{name}</span> }))} />
        </Panel>
      </section>

      {/* Open positions */}
      <section className="overflow-hidden rounded-2xl border border-border bg-surface">
        <h2 className="flex items-center gap-2 border-b border-border px-5 py-3.5 text-sm font-medium text-text">
          <Flame size={16} strokeWidth={1.75} className="text-text-2" />
          Open positions <span className="font-mono text-xs text-muted">{account.positions.length}</span>
        </h2>
        {account.positions.length === 0 ? (
          <p className="px-5 py-8 text-sm text-text-2">
            No open positions. Open any coin from{" "}
            <Link href="/radar" className="text-text underline underline-offset-2">Sol Radar</Link> or{" "}
            <Link href="/discover" className="text-text underline underline-offset-2">Discover</Link> and buy with demo money
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm tabular-nums">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="px-5 py-2.5 font-normal">Coin</th>
                  <th className="px-3 py-2.5 text-right font-normal">Amount</th>
                  <th className="px-3 py-2.5 text-right font-normal">Avg cost</th>
                  <th className="px-3 py-2.5 text-right font-normal">Price</th>
                  <th className="px-3 py-2.5 text-right font-normal">Value now</th>
                  <th className="px-3 py-2.5 font-normal">P&L</th>
                  <th className="px-5 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {account.positions.map((p) => {
                  const pnl = p.value_usd != null ? p.value_usd - p.cost_usd : null;
                  const pp = pnl != null ? (pnl / p.cost_usd) * 100 : null;
                  return (
                    <tr key={p.mint} className="border-t border-border transition-colors hover:bg-surface-2/60">
                      <td className="px-5 py-3">
                        <Link href={`/token/${p.mint}`} className="flex items-center gap-2.5 text-text hover:underline">
                          <TokenLogo src={image(p.mint)} symbol={p.symbol} size={28} />
                          <span className="font-medium">{p.symbol || `${p.mint.slice(0, 4)}…`}</span>
                        </Link>
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-text">{compact(p.tokens)}</td>
                      <td className="px-3 py-3 text-right font-mono text-text-2">{tinyPrice(p.cost_usd / p.tokens)}</td>
                      <td className="px-3 py-3 text-right font-mono text-text-2">{(p.market_usd ?? p.price_usd) != null ? tinyPrice((p.market_usd ?? p.price_usd)!) : "No price"}</td>
                      <td className="px-3 py-3 text-right font-mono text-text">
                        {p.value_usd != null ? money(p.value_usd) : "—"}
                        <span className="block text-[11px] text-muted">cost {money(p.cost_usd)}</span>
                      </td>
                      <td className="px-3 py-3">
                        {pnl == null ? (
                          <span className="text-muted">—</span>
                        ) : (
                          <div className="flex items-center gap-2.5">
                            <span className={`inline-flex min-w-16 justify-center rounded-md px-2 py-0.5 font-mono text-xs ${pnl >= 0 ? "bg-positive/12 text-positive" : "bg-negative/12 text-negative"}`}>
                              {pp! >= 0 ? "+" : ""}
                              {pp!.toFixed(1)}%
                            </span>
                            <span className={`font-mono ${tone(pnl)}`}>{signed(pnl)}</span>
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <Link href={`/token/${p.mint}`} className="rounded-lg border border-border px-3 py-1.5 text-xs text-text transition-colors hover:bg-surface-3">
                          Trade
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="border-t border-border px-5 py-2 text-[11px] text-muted">Value now is what each position would sell for at this moment, after price impact and fees</p>
          </div>
        )}
      </section>

      {features.weekly_recap && <WeekRecap trades={trades ?? []} />}
      {features.pnl_calendar && <PnlCalendar trades={trades ?? []} />}
      {features.achievements && <Achievements trades={trades ?? []} />}

      {/* Every trade, by day */}
      <section className="overflow-hidden rounded-2xl border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-3.5">
          <h2 className="flex items-center gap-2 text-sm font-medium text-text">
            <History size={16} strokeWidth={1.75} className="text-text-2" />
            Trade history <span className="font-mono text-xs text-muted">{shown.length}</span>
          </h2>
          <div className="flex rounded-lg border border-border p-0.5" role="group" aria-label="Show">
            {(
              [
                ["all", "All"],
                ["buys", "Buys"],
                ["sells", "Sells"],
                ["wins", "Wins"],
                ["losses", "Losses"],
              ] as const
            ).map(([k, label]) => (
              <button key={k} type="button" onClick={() => setFilter(k)} aria-pressed={filter === k} className={`h-7 rounded-md px-2.5 text-xs transition-colors ${filter === k ? "bg-surface-3 text-text" : "text-text-2 hover:text-text"}`}>
                {label}
              </button>
            ))}
          </div>
          {account.round > 0 && (
            <label className="ml-auto flex cursor-pointer items-center gap-2 text-xs text-text-2">
              <input type="checkbox" checked={allRounds} onChange={(e) => setAllRounds(e.target.checked)} className="accent-emerald" />
              Include earlier rounds
            </label>
          )}
        </div>
        {shown.length === 0 ? (
          <p className="px-5 py-8 text-sm text-text-2">No trades here</p>
        ) : (
          <div className="max-h-[640px] overflow-auto">
            {byDay(shown).map(([day, list]) => {
              const dayPnl = list.reduce((a, t) => a + (t.realized_usd ?? 0), 0);
              return (
                <div key={day}>
                  <div className="sticky top-0 z-10 flex items-center justify-between border-y border-border bg-surface-2/95 px-5 py-1.5 text-xs backdrop-blur">
                    <span className="text-text-2">{day}</span>
                    <span className={`font-mono tabular-nums ${tone(dayPnl)}`}>{list.some((t) => t.realized_usd != null) ? signed(dayPnl) : `${list.length} trades`}</span>
                  </div>
                  <ul>
                    {list.map((t) => (
                      <li key={t.id} className="flex items-center gap-3 border-t border-border px-5 py-2.5 text-sm first:border-t-0 hover:bg-surface-2/50">
                        <span className={`flex size-8 shrink-0 items-center justify-center rounded-full ${t.side === "buy" ? "bg-positive/12 text-positive" : "bg-negative/12 text-negative"}`} title={t.side === "buy" ? "Buy" : "Sell"}>
                          {t.side === "buy" ? <ArrowDownLeft size={15} strokeWidth={2} /> : <ArrowUpRight size={15} strokeWidth={2} />}
                        </span>
                        <Link href={`/token/${t.mint}`} className="flex min-w-0 items-center gap-2 text-text hover:underline">
                          <TokenLogo src={image(t.mint)} symbol={t.symbol} size={22} />
                          <span className="truncate font-medium">{t.symbol || `${t.mint.slice(0, 4)}…`}</span>
                        </Link>
                        <span className="hidden text-xs text-muted sm:inline">
                          {t.side === "buy" ? "bought" : "sold"} · {SOURCE[t.source] ?? "You"}
                          {allRounds ? ` · round ${t.round + 1}` : ""}
                        </span>
                        <span className="ml-auto hidden text-right font-mono text-xs text-text-2 md:block">
                          {money(Number(t.usd))}
                          <span className="block text-muted">@ {tinyPrice(Number(t.price_usd))}</span>
                        </span>
                        <span className={`w-24 text-right font-mono tabular-nums ${tone(t.realized_usd == null ? null : Number(t.realized_usd))}`}>{t.realized_usd == null ? <span className="text-muted">—</span> : signed(Number(t.realized_usd))}</span>
                        <span className="w-14 text-right font-mono text-xs text-muted">{new Date(t.ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
                        <ReplayButton onClick={() => openReplay({ mint: t.mint, symbol: t.symbol, image: image(t.mint), who: "Your demo trade", ...((pos) => ({ marks: demoMarks(pos), ids: pos.map((x) => x.id) }))(positionOf(trades ?? [], t)) })} />
                        {shareOn &&
                          (t.side === "sell" && t.realized_usd != null ? (
                            <button
                              type="button"
                              onClick={() => setSharing({ ...t, openedAt: opened.get(t.id) ?? null })}
                              title="Share card"
                              aria-label="Share card"
                              className="flex size-8 items-center justify-center rounded-lg border border-border text-text-2 transition-colors hover:bg-surface-3 hover:text-text"
                            >
                              <ImageIcon size={14} strokeWidth={1.5} />
                            </button>
                          ) : (
                            <span className="w-8" />
                          ))}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        )}
      </section>
      {sharing && <ShareCard trade={sharing} onClose={closeShare} />}
    </div>
  );
}

const SOURCE: Record<string, string> = { manual: "You", quick: "Quick Buy", sniper: "Sniper", tp: "Take profit", sl: "Stop loss", limit_buy: "Limit buy", limit_sell: "Limit sell", trail: "Trailing stop", grid: "Grid", copy: "Copy trading", rug_exit: "Rug exit" };

function byDay(list: DemoTrade[]): [string, DemoTrade[]][] {
  const out = new Map<string, DemoTrade[]>();
  for (const t of list) {
    const d = new Date(t.ts).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" });
    out.set(d, [...(out.get(d) ?? []), t]);
  }
  return [...out.entries()];
}

/** When the position each sell closed from was opened: its first buy since it was last empty. */
function openedAt(trades: DemoTrade[]) {
  const out = new Map<number, string>();
  const open = new Map<string, { tokens: number; since: string }>();
  for (const t of [...trades].sort((a, b) => a.id - b.id)) {
    const key = `${t.round}|${t.mint}`;
    const cur = open.get(key);
    if (t.side === "buy") {
      open.set(key, { tokens: (cur?.tokens ?? 0) + Number(t.tokens), since: cur && cur.tokens > 0 ? cur.since : t.ts });
    } else {
      if (cur) out.set(t.id, cur.since);
      const left = (cur?.tokens ?? 0) - Number(t.tokens);
      if (left <= (cur?.tokens ?? 0) * 1e-6) open.delete(key);
      else open.set(key, { tokens: left, since: cur!.since });
    }
  }
  return out;
}

function Title({ round }: { round?: number }) {
  return (
    <div>
      <h1 className="flex items-center gap-2.5 text-2xl font-semibold text-text">
        Portfolio
        <span className="rounded-md border border-warning/30 bg-warning/10 px-2 py-0.5 text-xs font-normal text-warning">Demo</span>
      </h1>
      <p className="mt-1 flex items-center gap-1.5 text-sm text-text-2">
        <Award size={14} strokeWidth={1.75} />
        Virtual money traded at live market prices{round ? ` · round ${round + 1}` : ""}
      </p>
    </div>
  );
}

function Line({ icon, k, v, sub, tone: t }: { icon: React.ReactNode; k: string; v: string; sub?: string; tone?: number }) {
  return (
    <div>
      <dt className="flex items-center gap-1.5 text-xs text-text-2">
        <span className="text-muted">{icon}</span>
        {k}
      </dt>
      <dd className={`mt-1 font-mono text-base tabular-nums ${tone(t ?? null)}`}>{v}</dd>
      {sub && <dd className="text-[11px] text-muted">{sub}</dd>}
    </div>
  );
}

function Tile({ icon, k, v, sub, tone: t, children }: { icon: React.ReactNode; k: string; v: string; sub?: string; tone?: number; children?: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-border bg-surface p-4 transition-colors hover:border-text/15">
      <p className="flex items-center gap-2 text-xs text-text-2">
        <span className="flex size-7 items-center justify-center rounded-lg bg-surface-3 text-text-2">{icon}</span>
        {k}
      </p>
      <p className={`mt-3 font-mono text-xl tabular-nums ${tone(t ?? null)}`}>{v}</p>
      {sub && <p className="mt-0.5 truncate text-xs text-muted">{sub}</p>}
      {children}
    </div>
  );
}

function Panel({ icon, title, note, children }: { icon: React.ReactNode; title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-surface">
      <h2 className="flex items-center gap-2 border-b border-border px-5 py-3.5 text-sm font-medium text-text">
        <span className="text-text-2">{icon}</span>
        {title}
        {note && <span className="ml-auto text-xs font-normal text-muted">{note}</span>}
      </h2>
      <div className="p-5">{children}</div>
    </section>
  );
}

const tone = (v: number | null) => (v == null || v === 0 ? "text-text" : v > 0 ? "text-positive" : "text-negative");
