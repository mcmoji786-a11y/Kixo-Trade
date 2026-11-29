"use client";

import { useState } from "react";
import Link from "next/link";
import { Bell, BookOpen, Coins, Crosshair, FlaskConical, History, Layers, ListFilter, Play, Radar, Rocket, RotateCcw, Square, Target, X } from "lucide-react";
import { useSniperAccount } from "./sniper-engine";
import { SniperBacktest } from "./sniper-backtest";
import { StrategyLibrary } from "./strategy-library";
import { SniperHistory } from "./sniper-history";
import { AmountField, Switch } from "./sniper-menu";
import { BreakEven, Coach, HowItWorks, SkipReasons, SniperSchool, useSnipeFees } from "./sniper-learn";
import { sol } from "@/lib/gateway";
import { tokenHref } from "@/lib/open-token";
import { activePreset, DEFAULT_SNIPER, pnl, PRESETS, useSniper, useSniperLog, useSniperScan, type ScanEntry, type SniperSettings, type SnipePosition } from "@/lib/sniper";
import { useFeatures } from "@/lib/features";
import { FeePresets } from "@/components/trade/fee-presets";
import { useMode } from "@/lib/demo";
import { useAccount } from "@/lib/account";
import { formatAge, useNow, useRadarFeed } from "@/components/radar/use-radar-feed";
import { Tick } from "@/components/token/tick";
import { TradeLink } from "@/components/token/trade-link";
import { TokenLogo } from "@/components/token/token-bits";

type Update = (p: Partial<SniperSettings>) => void;

/** Sniper page, laid out like a trading terminal: the command bar (status, figures, start
 *  and stop), the rules on the left, the live scanner with the snipes in the middle, and
 *  performance and coaching on the right. */
export function SniperBoard() {
  const sn = useSniper();
  const mode = useMode();
  const account = useAccount();
  const where = useSniperAccount();
  const { tokens, solUsd } = useRadarFeed();
  const now = useNow();
  const s = sn.settings;
  const price = (mint: string) => tokens.find((t) => t.mint === mint)?.market?.price_sol ?? null;
  const open = sn.positions.filter((p) => !p.exitTs);
  const closed = sn.positions.filter((p) => p.exitTs);
  const [tab, setTab] = useState<"open" | "history" | "test" | "learn">("open");

  const realized = closed.reduce((t, p) => t + (pnl(p, null).sol ?? 0), 0);
  const unrealized = open.reduce((t, p) => t + (pnl(p, price(p.mint)).sol ?? 0), 0);

  const tabs = [
    { key: "open", label: "Open snipes", Icon: Crosshair, n: open.length },
    { key: "history", label: "History", Icon: History, n: closed.length },
    { key: "test", label: "Test on yesterday", Icon: FlaskConical, n: null },
    { key: "learn", label: "Learn", Icon: BookOpen, n: null },
  ] as const;

  return (
    <section className="flex flex-col gap-4">
      <CommandBar s={s} update={sn.update} account={where.account} why={where.why} demo={mode === "demo" && account.status === "signed-in"} realized={realized} unrealized={unrealized} closed={closed} openCount={open.length} solUsd={solUsd} />

      {mode === "real" && account.status === "signed-in" && <RealSol s={s} update={sn.update} why={where.why} />}

      <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)_300px]">
        <ConfigPanel s={s} update={sn.update} reset={sn.reset} solUsd={solUsd} />

        <div className="flex min-w-0 flex-col gap-4">
          <LiveScanner on={s.enabled} onStart={() => sn.update({ enabled: true })} />

          <div className="min-w-0">
            <div role="tablist" aria-label="Snipes" className="mb-3 flex gap-1 overflow-x-auto border-b border-border">
              {tabs.map(({ key, label, Icon, n }) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  className={`-mb-px flex h-10 shrink-0 items-center gap-2 border-b-2 px-3 text-sm transition-colors ${tab === key ? "border-emerald text-text" : "border-transparent text-text-2 hover:text-text"}`}
                >
                  <Icon size={15} strokeWidth={1.75} />
                  {label}
                  {n != null && <span className="font-mono text-xs text-muted">{n}</span>}
                </button>
              ))}
            </div>
            {tab === "open" && <Positions list={open} price={price} now={now} solUsd={solUsd} onClose={(p) => sn.close(p.id, price(p.mint) ?? p.entryPrice)} empty={s.enabled ? <ScanStatus /> : "Start the sniper and its buys show here, with their live profit"} />}
            {tab === "history" && <SniperHistory closed={closed} solUsd={solUsd} onClear={sn.clearHistory} />}
            {tab === "test" && (
              <div className="flex flex-col gap-4">
                <SniperBacktest s={s} solUsd={solUsd} />
                <StrategyLibrary />
              </div>
            )}
            {tab === "learn" && (
              <div className="flex flex-col gap-4">
                <HowItWorks s={s} on={s.enabled} />
                <SniperSchool />
              </div>
            )}
          </div>
        </div>

        <aside className="grid content-start gap-4 lg:col-span-2 lg:grid-cols-2 xl:col-span-1 xl:grid-cols-1">
          <Performance closed={closed} />
          <BreakEven s={s} solUsd={solUsd} />
          <Coach s={s} closed={closed} solUsd={solUsd} />
          <SkipReasons on={s.enabled} />
        </aside>
      </div>
    </section>
  );
}

/* ---------- Command bar ---------- */

function CommandBar({
  s,
  update,
  account,
  why,
  demo,
  realized,
  unrealized,
  closed,
  openCount,
  solUsd,
}: {
  s: SniperSettings;
  update: Update;
  account: "paper" | "demo" | "real";
  why: string | null;
  demo: boolean;
  realized: number;
  unrealized: number;
  closed: SnipePosition[];
  openCount: number;
  solUsd: number | null;
}) {
  const scan = useSniperScan();
  const preset = PRESETS.find((p) => p.key === activePreset(s));
  const wins = closed.filter((p) => (pnl(p, null).sol ?? 0) > 0).length;
  const winRate = closed.length ? (wins / closed.length) * 100 : null;
  const where =
    account === "real"
      ? "Every buy and sell is a real trade from your Kixo wallet, signed in this browser"
      : demo
        ? "Every buy and sell is an order on your demo account, at live prices with fees"
        : (why ?? "Prices are real, buys are simulated. Switch to Demo to trade on your demo balance");
  return (
    <div className="rounded-2xl border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-4 px-5 py-4">
        <div className="flex items-center gap-3">
          <span className={`grid size-11 place-items-center rounded-xl ${s.enabled ? "bg-emerald/12 text-emerald" : "bg-surface-3 text-text-2"}`}>
            <Crosshair size={22} strokeWidth={1.75} />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-medium text-text">Sniper</h1>
              {account === "real" ? (
                <span className="rounded-md border border-emerald/40 px-1.5 py-px text-[11px] text-emerald">Real SOL</span>
              ) : demo ? (
                <span className="rounded-md border border-cyan/30 px-1.5 py-px text-[11px] text-cyan">Demo account</span>
              ) : (
                <span className="rounded-md border border-warning/30 px-1.5 py-px text-[11px] text-warning">Paper</span>
              )}
            </div>
            <p className={`mt-0.5 flex items-center gap-1.5 text-xs ${s.enabled ? "text-emerald" : "text-muted"}`}>
              <span className={`size-1.5 rounded-full ${s.enabled ? "live-ring bg-emerald" : "bg-muted"}`} />
              {s.enabled ? `Sniping · ${preset ? preset.label : "Custom"} rules` : "Stopped"}
            </p>
          </div>
        </div>

        <dl className="grid w-full grid-cols-3 gap-x-4 gap-y-3 sm:flex sm:w-auto sm:flex-1 sm:flex-wrap sm:items-center sm:gap-x-8">
          <Kpi label="Realised" value={`${realized >= 0 ? "+" : ""}${sol(realized)}`} sub={dollars(realized, solUsd)} raw={realized} tone={realized > 0 ? "text-positive" : realized < 0 ? "text-negative" : "text-text"} />
          <Kpi label="Open P&L" value={`${unrealized >= 0 ? "+" : ""}${sol(unrealized)}`} sub={dollars(unrealized, solUsd)} raw={unrealized} tone={unrealized > 0 ? "text-positive" : unrealized < 0 ? "text-negative" : "text-text"} />
          <Kpi label="Win rate" value={winRate != null ? `${winRate.toFixed(0)}%` : "—"} sub={`${wins} of ${closed.length}`} raw={winRate} />
          <Kpi label="Open" value={`${openCount} / ${s.maxOpen}`} sub="snipes" />
          <Kpi label="Last 10 min" value={`${scan.bought} / ${scan.checked}`} sub="bought / checked" />
        </dl>

        <button
          type="button"
          onClick={() => update({ enabled: !s.enabled })}
          className={`flex h-11 w-full items-center justify-center gap-2 rounded-xl px-5 text-sm font-medium transition-colors sm:w-auto ${s.enabled ? "border border-negative/40 text-negative hover:bg-negative/10" : "bg-emerald text-bg hover:bg-emerald/90"}`}
        >
          {s.enabled ? <Square size={14} strokeWidth={2} fill="currentColor" /> : <Play size={15} strokeWidth={2} fill="currentColor" />}
          {s.enabled ? "Stop sniper" : "Start sniper"}
        </button>
      </div>
      <p className="border-t border-border px-5 py-2.5 text-xs text-text-2">
        Buys new launches that pass your rules the moment they qualify and sells on your exits. {where}. It runs while Kixo is open in this browser
      </p>
    </div>
  );
}

function Kpi({ label, value, sub, raw, tone = "text-text" }: { label: string; value: string; sub?: string; raw?: number | null; tone?: string }) {
  return (
    <div className="min-w-24">
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className={`font-mono text-base tabular-nums whitespace-nowrap ${tone}`}>
        <Tick value={raw ?? null}>{value}</Tick>
      </dd>
      {sub && <p className="font-mono text-[10px] text-muted">{sub}</p>}
    </div>
  );
}

function RealSol({ s, update, why }: { s: SniperSettings; update: Update; why: string | null }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-surface px-5 py-3">
      <div className="max-w-2xl">
        <p className="text-sm text-text">Use real SOL</p>
        <p className="mt-0.5 text-xs text-text-2">The sniper buys and sells from your Kixo wallet with the same checks as a manual trade. Real money can be lost fast on new launches. It trades only while this tab is open and the wallet is unlocked</p>
        {s.realEnabled && why && <p className="mt-1 text-xs text-warning">{why}</p>}
      </div>
      <div className="flex items-center gap-4">
        <label className="flex items-center gap-2 text-xs text-text-2">
          Most per 24 h
          <span className="flex h-8 items-center gap-1 rounded-lg border border-border bg-bg px-2">
            <input type="number" min={0.01} step={0.1} value={s.realDailyCapSol} onChange={(e) => update({ realDailyCapSol: Math.max(0.01, Number(e.target.value) || 0.01) })} className="w-16 bg-transparent font-mono text-sm tabular-nums text-text outline-none" />
            <span className="text-muted">SOL</span>
          </span>
        </label>
        <Switch
          on={s.realEnabled}
          onChange={() => {
            if (!s.realEnabled && !confirm(`Let the sniper trade real SOL from your Kixo wallet, up to ${s.realDailyCapSol} SOL a day? You can turn it off at any time`)) return;
            update({ realEnabled: !s.realEnabled });
          }}
          label="Use real SOL"
        />
      </div>
    </div>
  );
}

/* ---------- Rules panel ---------- */

const CONFIG_TABS = [
  { key: "strategy", label: "Strategy", Icon: Layers },
  { key: "buy", label: "Buy", Icon: Rocket },
  { key: "sell", label: "Sell", Icon: Target },
  { key: "filters", label: "Filters", Icon: ListFilter },
  { key: "fees", label: "Fees", Icon: Coins },
  { key: "alerts", label: "Alerts", Icon: Bell },
] as const;
type ConfigTab = (typeof CONFIG_TABS)[number]["key"];

function ConfigPanel({ s, update, reset, solUsd }: { s: SniperSettings; update: Update; reset: () => void; solUsd: number | null }) {
  const [tab, setTab] = useState<ConfigTab>("strategy");
  const preset = PRESETS.find((p) => p.key === activePreset(s));
  return (
    <div className="self-start overflow-hidden rounded-2xl border border-border bg-surface lg:sticky lg:top-4">
      <div className="flex items-center justify-between px-4 pt-4 pb-3">
        <div>
          <p className="text-sm font-medium text-text">Rules</p>
          <p className="text-[11px] text-muted">{preset ? `${preset.label} strategy` : "Custom"} · applied from the next launch</p>
        </div>
        <button type="button" onClick={reset} className="flex h-7 items-center gap-1.5 rounded-lg border border-border px-2.5 text-[11px] text-text-2 hover:bg-surface-3 hover:text-text" title={`Back to defaults (${DEFAULT_SNIPER.buySol} SOL, +${DEFAULT_SNIPER.takeProfitPct}% / −${DEFAULT_SNIPER.stopLossPct}%)`}>
          <RotateCcw size={11} strokeWidth={1.75} />
          Defaults
        </button>
      </div>
      <div role="tablist" aria-label="Rules" className="grid grid-cols-6 border-y border-border">
        {CONFIG_TABS.map(({ key, label, Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`-mb-px flex flex-col items-center gap-1 border-b-2 py-2.5 text-[10px] transition-colors ${tab === key ? "border-emerald bg-surface-2 text-text" : "border-transparent text-muted hover:text-text"}`}
          >
            <Icon size={15} strokeWidth={1.75} />
            {label}
          </button>
        ))}
      </div>
      <div className="px-4 py-3">
        {tab === "strategy" && <StrategyTab s={s} update={update} />}
        {tab === "buy" && (
          <>
            <div className="py-2">
              <AmountField s={s} update={update} solUsd={solUsd} />
            </div>
            <Row label="Max coin age" hint="Only launches younger than this are bought">
              <Num value={s.maxAgeSecs} step={10} unit="s" onChange={(v) => update({ maxAgeSecs: v ?? 0 })} />
            </Row>
            <Row label="Costs" hint="Price slip and fees counted on each side, for paper results">
              <Num value={s.slippagePct} step={0.5} unit="%" onChange={(v) => update({ slippagePct: v ?? 0 })} />
            </Row>
            <Row label="Max open" hint="Snipes held at the same time">
              <Num value={s.maxOpen} step={1} onChange={(v) => update({ maxOpen: Math.round(v ?? 0) })} />
            </Row>
            <Row label="Max per hour" hint="New buys in any hour">
              <Num value={s.maxPerHour} step={1} onChange={(v) => update({ maxPerHour: Math.round(v ?? 0) })} />
            </Row>
          </>
        )}
        {tab === "sell" && (
          <>
            <ExitMap s={s} />
            <Row label="Take profit" hint="Sells when the coin is up this much">
              <Num value={s.takeProfitPct} step={5} unit="%" tone="text-positive" onChange={(v) => update({ takeProfitPct: v ?? 0 })} />
            </Row>
            <Row label="Stop loss" hint="Sells when the coin is down this much">
              <Num value={s.stopLossPct} step={5} unit="%" tone="text-negative" onChange={(v) => update({ stopLossPct: v ?? 0 })} />
            </Row>
            <Row label="Trailing stop" hint="Sells this far under its best since the buy. 0 is off">
              <Num value={s.trailingPct} step={5} unit="%" onChange={(v) => update({ trailingPct: v ?? 0 })} />
            </Row>
            <Row label="Max hold" hint="Sells whatever is left after this">
              <Num value={s.maxHoldMins} step={5} unit="min" onChange={(v) => update({ maxHoldMins: v ?? 0 })} />
            </Row>
          </>
        )}
        {tab === "filters" && <FiltersTab s={s} update={update} />}
        {tab === "fees" && <FeesTab s={s} update={update} solUsd={solUsd} />}
        {tab === "alerts" && (
          <>
            <p className="py-2 text-[11px] text-muted">Told on every buy and sell, on any page of Kixo</p>
            <Toggle label="Pop-up in Kixo" on={s.notifyToast} onChange={() => update({ notifyToast: !s.notifyToast })} />
            <Toggle label="Sound" on={s.notifySound} onChange={() => update({ notifySound: !s.notifySound })} />
            <Toggle
              label="Desktop notification"
              on={s.notifyDesktop}
              onChange={async () => {
                if (!s.notifyDesktop && typeof Notification !== "undefined" && Notification.permission !== "granted") {
                  if ((await Notification.requestPermission()) !== "granted") return;
                }
                update({ notifyDesktop: !s.notifyDesktop });
              }}
            />
          </>
        )}
      </div>
    </div>
  );
}

function StrategyTab({ s, update }: { s: SniperSettings; update: Update }) {
  const aiOn = useFeatures().ai_autotrade;
  const active = activePreset(s);
  return (
    <div className="flex flex-col gap-2 py-1">
      {PRESETS.filter((p) => p.key !== "kixo-ai" || aiOn).map((p) => {
        const on = active === p.key;
        const v = { ...s, ...p.patch } as SniperSettings;
        return (
          <button
            key={p.key}
            type="button"
            onClick={() => update(p.patch)}
            aria-pressed={on}
            className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${on ? "border-emerald/50 bg-emerald/5" : "border-border hover:border-text/20 hover:bg-surface-2"}`}
          >
            <span className={`grid size-4 shrink-0 place-items-center rounded-full border ${on ? "border-emerald" : "border-text/30"}`}>{on && <span className="size-2 rounded-full bg-emerald" />}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-text">{p.label}</span>
              <span className="block truncate text-[11px] text-muted">{p.hint}</span>
            </span>
            <span className="shrink-0 text-right font-mono text-[11px] leading-4 tabular-nums">
              <span className="block text-positive">+{v.takeProfitPct}%</span>
              <span className="block text-negative">−{v.stopLossPct}%</span>
            </span>
          </button>
        );
      })}
      <p className="pt-1 text-[11px] leading-4 text-muted">{active ? "One click fills every rule. Change any rule and it becomes your own (Custom)" : "Your own rules. Pick a strategy to start again from one"}</p>
    </div>
  );
}

function FiltersTab({ s, update }: { s: SniperSettings; update: Update }) {
  const tone = s.minSafety >= 75 ? "text-positive" : s.minSafety >= 50 ? "text-warning" : "text-negative";
  return (
    <>
      <div className="border-b border-border py-2.5">
        <div className="flex items-baseline justify-between">
          <span className="text-xs text-text-2">Safety score</span>
          <span className={`font-mono text-sm ${tone}`}>{s.minSafety}+</span>
        </div>
        <input type="range" min={0} max={90} step={5} value={s.minSafety} onChange={(e) => update({ minSafety: Number(e.target.value) })} className="mt-2 w-full accent-emerald" aria-label="Minimum safety score" />
        <div className="flex justify-between font-mono text-[10px] text-muted">
          <span>0 risky</span>
          <span>90 strict</span>
        </div>
      </div>
      <Row label="Min holders" hint="Too few holders is a common rug sign">
        <Num value={s.minHolders} step={5} nullable onChange={(v) => update({ minHolders: v })} />
      </Row>
      <Row label="Min trades">
        <Num value={s.minTrades} step={5} nullable onChange={(v) => update({ minTrades: v })} />
      </Row>
      <Row label="Max dev holds" hint="The creator's share of the supply">
        <Num value={s.maxDevPct} step={1} unit="%" nullable onChange={(v) => update({ maxDevPct: v })} />
      </Row>
      <Row label="Max top 10 hold">
        <Num value={s.maxTop10Pct} step={5} unit="%" nullable onChange={(v) => update({ maxTop10Pct: v })} />
      </Row>
      <Row label="Max bundles" hint="Wallets that bought together at launch">
        <Num value={s.maxBundlePct} step={5} unit="%" nullable onChange={(v) => update({ maxBundlePct: v })} />
      </Row>
      <Row label="Max early buyers" hint="Bought in the first 3 seconds">
        <Num value={s.maxEarlyBuyerPct} step={5} unit="%" nullable onChange={(v) => update({ maxEarlyBuyerPct: v })} />
      </Row>
      <Toggle label="Social links required" on={s.socialsRequired} onChange={() => update({ socialsRequired: !s.socialsRequired })} />
      <Toggle label="Skip copied symbols" on={s.skipCopiedSymbols} onChange={() => update({ skipCopiedSymbols: !s.skipCopiedSymbols })} />
      <Toggle label="Skip devs who rugged before" on={s.skipRepeatRuggers} onChange={() => update({ skipRepeatRuggers: !s.skipRepeatRuggers })} />
      <p className="pt-2 text-[11px] leading-4 text-muted">Empty turns a rule off. A dev selling always blocks a buy</p>
    </>
  );
}

/** Which fee preset (P1 to P3) the sniper's buys and sells pay, and what that costs on one
 *  snipe. The presets are the account's, the same as on the trade page. */
function FeesTab({ s, update, solUsd }: { s: SniperSettings; update: Update; solUsd: number | null }) {
  const fees = useSnipeFees(s, solUsd);
  return (
    <div className="py-1">
      <FeePresets side="buy" compact label="Buy" index={s.buyFee} onPick={(n) => update({ buyFee: n })} amountSol={fees.sizeSol ?? undefined} />
      <FeePresets side="sell" compact label="Sell" index={s.sellFee} onPick={(n) => update({ sellFee: n })} />
      <dl className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border font-mono text-sm tabular-nums">
        <div className="bg-surface px-3 py-2">
          <dt className="font-sans text-[10px] text-muted">Per snipe</dt>
          <dd className="text-text">{fees.pct != null ? `${fees.solFees.toFixed(4)} SOL` : "Auto"}</dd>
        </div>
        <div className="bg-surface px-3 py-2">
          <dt className="font-sans text-[10px] text-muted">Of the buy size</dt>
          <dd className={fees.pct != null && fees.pct > 3 ? "text-warning" : "text-text"}>{fees.pct != null ? `${fees.pct.toFixed(1)}%` : "tiny"}</dd>
        </div>
      </dl>
      <p className="mt-3 text-[11px] leading-4 text-muted">Priority fee, tip, slippage and MEV protection on every snipe, demo and real. The gear edits a preset; P1 to P3 are shared with the trade page</p>
    </div>
  );
}

/** Where the exits sit around the buy price, to scale. */
function ExitMap({ s }: { s: SniperSettings }) {
  const span = s.stopLossPct + s.takeProfitPct || 1;
  const sl = (s.stopLossPct / span) * 100;
  return (
    <div className="border-b border-border py-3">
      <div className="flex h-2 overflow-hidden rounded-full">
        <span className="bg-negative/60" style={{ width: `${sl}%` }} />
        <span className="w-0.5 bg-text" />
        <span className="flex-1 bg-positive/50" />
      </div>
      <div className="relative mt-1.5 h-4 font-mono text-[10px] tabular-nums">
        <span className="absolute left-0 text-negative">−{s.stopLossPct}%</span>
        <span className="absolute -translate-x-1/2 text-text-2" style={{ left: `${sl}%` }}>
          buy
        </span>
        <span className="absolute right-0 text-positive">+{s.takeProfitPct}%</span>
      </div>
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border py-2.5 last:border-0">
      <span className="min-w-0">
        <span className="block text-xs text-text-2">{label}</span>
        {hint && <span className="block text-[10px] leading-3.5 text-muted">{hint}</span>}
      </span>
      {children}
    </div>
  );
}

/** A compact number box with its unit; with `nullable`, empty (or 0) turns the rule off. */
function Num({ value, step, unit, nullable, tone = "text-text", onChange }: { value: number | null; step: number; unit?: string; nullable?: boolean; tone?: string; onChange: (v: number | null) => void }) {
  return (
    <span className="flex h-8 w-28 shrink-0 items-center rounded-lg border border-border bg-bg px-2 focus-within:border-emerald/50">
      <input
        type="number"
        min={0}
        step={step}
        value={value ?? ""}
        placeholder={nullable ? "off" : undefined}
        onChange={(e) => {
          const v = Math.max(0, Number(e.target.value) || 0);
          onChange(nullable && !v ? null : v);
        }}
        className={`w-full min-w-0 bg-transparent text-right font-mono text-sm tabular-nums outline-none placeholder:text-muted ${tone}`}
      />
      {unit && <span className="ml-1 font-mono text-[11px] text-muted">{unit}</span>}
    </span>
  );
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: () => void | Promise<void> }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border py-2.5 text-xs text-text-2 last:border-0">
      {label}
      <Switch on={on} onChange={() => void onChange()} label={label} />
    </div>
  );
}

/* ---------- Live scanner ---------- */

type ScanFilter = "all" | "bought" | "skipped";

/** Every launch the sniper checked in the last minutes, newest first, with what it saw and
 *  what the rules said. */
function LiveScanner({ on, onStart }: { on: boolean; onStart: () => void }) {
  const log = useSniperLog();
  const scan = useSniperScan();
  const [filter, setFilter] = useState<ScanFilter>("all");
  const rows = log.filter((e) => (filter === "all" ? true : filter === "bought" ? !e.reasons.length : e.reasons.length > 0));
  return (
    <section className="flex flex-col overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2.5">
          <Radar size={16} strokeWidth={1.75} className={on ? "text-emerald" : "text-text-2"} />
          <span className="text-sm font-medium text-text">Live scanner</span>
          <span className={`flex items-center gap-1.5 text-xs ${on ? "text-emerald" : "text-muted"}`}>
            <span className={`size-1.5 rounded-full ${on ? "live-ring bg-emerald" : "bg-muted"}`} />
            {on ? "live" : "stopped"}
          </span>
          <span className="hidden font-mono text-xs text-muted sm:inline">
            {scan.checked} checked · {scan.bought} bought · 10 min
          </span>
        </div>
        <div className="flex rounded-lg border border-border p-0.5" role="group" aria-label="Show">
          {(["all", "bought", "skipped"] as const).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={`h-7 rounded-md px-3 text-xs capitalize transition-colors ${filter === f ? "bg-surface-3 text-text" : "text-muted hover:text-text"}`}>
              {f}
            </button>
          ))}
        </div>
      </div>

      {!on && log.length === 0 ? (
        <div className="flex flex-col items-center gap-3 px-8 py-14 text-center">
          <span className="grid size-12 place-items-center rounded-2xl bg-surface-3 text-text-2">
            <Radar size={22} strokeWidth={1.5} />
          </span>
          <p className="text-sm text-text">Every new launch, checked live</p>
          <p className="max-w-md text-xs text-text-2">Start the sniper and each new Solana coin appears here the second it launches, with its market cap, holders, dev share and safety, and whether your rules bought it or why they skipped it</p>
          <button type="button" onClick={onStart} className="mt-1 flex h-9 items-center gap-2 rounded-lg bg-emerald px-4 text-sm font-medium text-bg hover:bg-emerald/90">
            <Play size={13} strokeWidth={2} fill="currentColor" />
            Start sniper
          </button>
        </div>
      ) : rows.length === 0 ? (
        <p className="px-8 py-14 text-center text-sm text-muted">{filter === "bought" ? "Nothing bought yet. Launches that pass every rule show here" : "Waiting for new launches. They arrive every few seconds"}</p>
      ) : (
        <div className="max-h-[460px] overflow-auto">
          <table className="w-full min-w-170 text-sm whitespace-nowrap">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr className="h-9 border-b border-border text-left text-[11px] text-muted">
                <th className="pl-4 font-normal">Coin</th>
                <th className="px-3 text-right font-normal">Age</th>
                <th className="px-3 text-right font-normal">MC</th>
                <th className="px-3 text-right font-normal">Holders</th>
                <th className="px-3 text-right font-normal">Dev</th>
                <th className="px-3 text-right font-normal">Top 10</th>
                <th className="px-3 text-right font-normal">Safety</th>
                <th className="px-3 pr-4 font-normal">Result</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <ScanRow key={e.mint} e={e} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ScanRow({ e }: { e: ScanEntry }) {
  const bought = e.reasons.length === 0;
  return (
    <tr className={`row-in h-11 border-b border-border last:border-0 hover:bg-surface-2 ${bought ? "bg-emerald/5" : ""}`}>
      <td className="pl-4">
        <Link href={tokenHref(e.mint)} className="flex items-center gap-2.5">
          <TokenLogo src={e.image} symbol={e.symbol} size={24} />
          <span className="flex flex-col leading-4">
            <span className="text-text hover:text-cyan">{e.symbol || `${e.mint.slice(0, 4)}…`}</span>
            <span className="text-[10px] text-muted">{e.launchpad}</span>
          </span>
        </Link>
      </td>
      <td className="px-3 text-right font-mono text-xs text-text-2">{formatAge(e.age)}</td>
      <td className="px-3 text-right font-mono text-xs text-text-2">{e.mcSol.toFixed(1)} SOL</td>
      <td className="px-3 text-right font-mono text-xs text-text-2">{e.holders}</td>
      <td className="px-3 text-right font-mono text-xs text-text-2">{e.devPct.toFixed(1)}%</td>
      <td className="px-3 text-right font-mono text-xs text-text-2">{e.top10Pct.toFixed(0)}%</td>
      <td className={`px-3 text-right font-mono text-xs ${e.safety == null ? "text-muted" : e.safety >= 75 ? "text-positive" : e.safety >= 50 ? "text-warning" : "text-negative"}`}>{e.safety != null ? e.safety : "—"}</td>
      <td className="px-3 pr-4">
        {bought ? (
          <span className="inline-flex h-6 items-center gap-1.5 rounded-md bg-emerald/15 px-2 text-xs text-emerald">
            <Crosshair size={12} strokeWidth={2} />
            Bought
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-flex h-6 items-center rounded-md border border-border px-2 text-xs text-text-2">{e.reasons[0]}</span>
            {e.reasons.length > 1 && (
              <span className="font-mono text-[11px] text-muted" title={e.reasons.slice(1).join(", ")}>
                +{e.reasons.length - 1}
              </span>
            )}
          </span>
        )}
      </td>
    </tr>
  );
}

/* ---------- Right column ---------- */

function Performance({ closed }: { closed: SnipePosition[] }) {
  const results = closed.map((p) => pnl(p, null).pct ?? 0);
  const best = results.length ? Math.max(...results) : null;
  const worst = results.length ? Math.min(...results) : null;
  const wins = results.filter((r) => r > 0).length;
  return (
    <section className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-medium text-text">Performance</h2>
        <span className="font-mono text-xs text-muted">{closed.length} closed</span>
      </div>
      <Equity points={equityCurve(closed)} />
      <dl className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border font-mono text-sm tabular-nums">
        <div className="bg-surface px-3 py-2">
          <dt className="font-sans text-[10px] text-muted">Best</dt>
          <dd className="text-positive">{best != null ? `${best >= 0 ? "+" : ""}${best.toFixed(0)}%` : "—"}</dd>
        </div>
        <div className="bg-surface px-3 py-2">
          <dt className="font-sans text-[10px] text-muted">Worst</dt>
          <dd className="text-negative">{worst != null ? `${worst.toFixed(0)}%` : "—"}</dd>
        </div>
        <div className="bg-surface px-3 py-2">
          <dt className="font-sans text-[10px] text-muted">Wins</dt>
          <dd className="text-text">{wins}</dd>
        </div>
        <div className="bg-surface px-3 py-2">
          <dt className="font-sans text-[10px] text-muted">Losses</dt>
          <dd className="text-text">{closed.length - wins}</dd>
        </div>
      </dl>
    </section>
  );
}

/* ---------- Open snipes ---------- */

function Positions({ list, price, now, solUsd, onClose, empty }: { list: SnipePosition[]; price: (m: string) => number | null; now: number; solUsd: number | null; onClose: (p: SnipePosition) => void; empty: React.ReactNode }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-surface">
      {list.length === 0 ? (
        <p className="flex flex-col items-center gap-2 px-8 py-12 text-center text-sm text-muted">
          <Crosshair size={18} strokeWidth={1.5} />
          {empty}
        </p>
      ) : (
        <div className="max-h-105 overflow-auto">
          <table className="w-full min-w-160 text-sm whitespace-nowrap">
            <thead className="sticky top-0 bg-surface">
              <tr className="h-9 border-b border-border text-left text-[11px] text-muted">
                <th className="pl-4 font-normal">Coin</th>
                <th className="px-3 text-right font-normal">Size</th>
                <th className="px-3 text-right font-normal">Entry MC</th>
                <th className="px-3 text-right font-normal">Safety</th>
                <th className="px-3 text-right font-normal">P&amp;L</th>
                <th className="px-3 font-normal">Held</th>
                <th className="pr-4" />
              </tr>
            </thead>
            <tbody>
              {list.map((p) => {
                const r = pnl(p, price(p.mint));
                const up = (r.sol ?? 0) >= 0;
                return (
                  <tr key={p.id} className="row-in h-11 border-b border-border last:border-0 hover:bg-surface-2">
                    <td className="pl-4">
                      <Link href={tokenHref(p.mint)} className="text-text hover:text-cyan">
                        {p.symbol || `${p.mint.slice(0, 4)}…`}
                      </Link>
                      <span className="ml-2 text-[10px] text-muted">{p.account ?? "paper"}</span>
                    </td>
                    <td className="px-3 text-right font-mono text-text-2">
                      {sol(p.sizeSol)}
                      {solUsd ? <span className="ml-1.5 text-xs text-muted">${(p.sizeSol * solUsd).toFixed(2)}</span> : null}
                    </td>
                    <td className="px-3 text-right font-mono text-text-2">{p.entryMcSol.toFixed(1)} SOL</td>
                    <td className={`px-3 text-right font-mono ${p.entrySafety == null ? "text-muted" : p.entrySafety >= 75 ? "text-positive" : p.entrySafety >= 50 ? "text-warning" : "text-negative"}`}>{p.entrySafety != null ? `${p.entrySafety}%` : "—"}</td>
                    <td className={`px-3 text-right font-mono ${r.sol == null ? "text-muted" : up ? "text-positive" : "text-negative"}`}>
                      <Tick value={r.pct}>
                        {r.sol == null ? "—" : `${up ? "+" : ""}${sol(r.sol)}`}
                        {r.pct != null && <span className="ml-1.5 text-xs opacity-80">{`${up ? "+" : ""}${r.pct.toFixed(0)}%`}</span>}
                      </Tick>
                    </td>
                    <td className="px-3 text-xs text-text-2">{now ? formatAge(now / 1000 - p.entryTs) : "—"}</td>
                    <td className="pr-4 text-right">
                      <span className="inline-flex items-center gap-2">
                        <button type="button" onClick={() => onClose(p)} className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs text-text-2 hover:border-negative/40 hover:text-negative">
                          <X size={12} strokeWidth={1.5} />
                          Sell
                        </button>
                        <TradeLink mint={p.mint} />
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Realised profit after each closed snipe, with a zero line. */
function Equity({ points }: { points: number[] }) {
  if (points.length < 2) return <p className="flex h-28 items-center justify-center text-xs text-muted">The curve draws after two closed snipes</p>;
  const w = 600;
  const h = 140;
  const all = [0, ...points];
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const span = hi - lo || 1;
  const x = (i: number) => (i / (all.length - 1)) * w;
  const y = (v: number) => 6 + (1 - (v - lo) / span) * (h - 12);
  const d = all.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const up = points[points.length - 1] >= 0;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={`mt-3 h-28 w-full ${up ? "text-positive" : "text-negative"}`} preserveAspectRatio="none" role="img" aria-label="Realised profit over time">
      <line x1="0" x2={w} y1={y(0)} y2={y(0)} stroke="currentColor" strokeOpacity="0.2" strokeDasharray="4 4" />
      <path d={`${d}L${w},${y(0)}L0,${y(0)}Z`} fill="currentColor" opacity="0.08" />
      <path d={d} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

function equityCurve(closed: SnipePosition[]) {
  const sorted = [...closed].sort((a, b) => (a.exitTs ?? 0) - (b.exitTs ?? 0));
  const out: number[] = [];
  for (const p of sorted) out.push((out.at(-1) ?? 0) + (pnl(p, null).sol ?? 0));
  return out;
}

/** The same amount in dollars at the live SOL price, signed. */
function dollars(solAmount: number, solUsd: number | null) {
  if (!solUsd) return undefined;
  const v = solAmount * solUsd;
  return `${v >= 0 ? "+" : "−"}$${Math.abs(v).toFixed(2)}`;
}

/** While nothing passes: how many launches the sniper checked and why it skipped them. */
function ScanStatus() {
  const scan = useSniperScan();
  if (!scan.checked) return <>Waiting for a launch that passes your rules</>;
  return (
    <span className="flex flex-col items-center gap-1">
      <span>
        Checked {scan.checked} new launch{scan.checked === 1 ? "" : "es"} in the last 10 minutes. None passes your rules right now
      </span>
      {scan.top.length > 0 && <span className="text-xs text-muted">Most were skipped for: {scan.top.map(([r, n]) => `${r} (${n})`).join(", ")}. The Aggressive strategy or looser filters buy more often</span>}
    </span>
  );
}
