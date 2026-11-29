"use client";
/* The parts of the Sniper page that teach as they show: how the sniper works with your own
   numbers in each step, what win rate your exits need to break even, the strategies side by
   side, and why launches were skipped in the last 10 minutes. */
import { useState } from "react";
import { BadgeCheck, BookOpen, Bot, ChevronDown, CircleCheck, Coins, Gauge, Info, Lightbulb, Radar, Rocket, ScanSearch, Shield, ShieldAlert, ShieldCheck, Swords, Target, TrendingUp, TriangleAlert } from "lucide-react";
import { activePreset, pnl, PRESETS, useSniperScan, type SnipePosition, type SniperSettings } from "@/lib/sniper";
import { useFeatures } from "@/lib/features";
import { useSettings } from "@/lib/settings";
import { feeAt, presetCost } from "@/components/trade/fee-presets";

/** The size of one snipe in SOL, and what the picked fee presets cost on a buy and a sell
 *  together, as a percent of it (null while a preset is Auto, whose fee the network sets). */
export function useSnipeFees(s: SniperSettings, solUsd: number | null) {
  const t = useSettings().settings.trading;
  const buy = feeAt(t, "buy", s.buyFee);
  const sell = feeAt(t, "sell", s.sellFee);
  const sizeSol = s.buyUnit === "USD" ? (solUsd ? s.buyUsd / solUsd : null) : s.buySol;
  const b = presetCost(buy);
  const se = presetCost(sell);
  const solFees = (b ?? 0) + (se ?? 0);
  const pct = sizeSol && (b != null || se != null) ? (solFees / sizeSol) * 100 : null;
  return { buy, sell, sizeSol, solFees, pct };
}

/** What one win and one loss are worth after costs and fees, and the win rate that only
 *  breaks even. */
export function breakEvenOf(s: SniperSettings, feePct: number) {
  const cost = (s.slippagePct * 2 + feePct) / 100;
  const win = s.takeProfitPct / 100 - cost;
  const loss = s.stopLossPct / 100 + cost;
  const need = win > 0 ? loss / (win + loss) : 1;
  const ratio = loss > 0 ? win / loss : 0;
  return { win, loss, need, ratio };
}

/** Watch, check, buy, sell: the pipeline, each step with the numbers it uses now. */
export function HowItWorks({ s, on }: { s: SniperSettings; on: boolean }) {
  const scan = useSniperScan();
  const checks = [
    s.minSafety ? `safety ${s.minSafety}+` : null,
    s.minHolders ? `${s.minHolders}+ holders` : null,
    s.maxDevPct ? `dev under ${s.maxDevPct}%` : null,
    s.maxTop10Pct ? `top 10 under ${s.maxTop10Pct}%` : null,
    s.aiMaxDump != null ? `AI crash under ${s.aiMaxDump}%` : null,
    s.socialsRequired ? "has socials" : null,
  ].filter(Boolean) as string[];
  const steps = [
    { Icon: Radar, title: "Watch", body: `Every new Solana launch, the second it appears, while it is under ${s.maxAgeSecs}s old`, live: on ? `${scan.checked} checked in 10 min` : "Off" },
    { Icon: ScanSearch, title: "Check", body: checks.length ? `It must pass: ${checks.slice(0, 4).join(", ")}${checks.length > 4 ? ` and ${checks.length - 4} more` : ""}. A dev selling always blocks it` : "No filters: it buys almost anything (risky)", live: on ? `${scan.checked - scan.bought} skipped` : "—" },
    { Icon: Rocket, title: "Buy", body: `${s.buyUnit === "USD" ? `$${s.buyUsd}` : `${s.buySol} SOL`} a coin, at most ${s.maxOpen} open and ${s.maxPerHour} an hour, ${s.slippagePct}% costs counted`, live: on ? `${scan.bought} bought` : "—" },
    { Icon: Target, title: "Sell", body: `At +${s.takeProfitPct}%, at −${s.stopLossPct}%${s.trailingPct ? `, ${s.trailingPct}% under its best` : ""}, or after ${s.maxHoldMins} min, whichever comes first`, live: "Automatic" },
  ];
  return (
    <section className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-medium text-text">How your sniper works</h2>
        <span className="text-xs text-muted">with your rules right now</span>
      </div>
      <ol className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {steps.map(({ Icon, title, body, live }, i) => (
          <li key={title} className="relative flex flex-col rounded-xl border border-border bg-bg/40 p-4">
            {i < steps.length - 1 && <span className="absolute top-9 -right-3 hidden h-px w-3 bg-border xl:block" aria-hidden="true" />}
            <div className="flex items-center gap-2.5">
              <span className={`flex size-9 items-center justify-center rounded-lg ${on ? "bg-emerald/12 text-emerald" : "bg-surface-3 text-text-2"}`}>
                <Icon size={18} strokeWidth={1.75} />
              </span>
              <span className="text-sm font-medium text-text">
                <span className="mr-1.5 font-mono text-xs text-muted">{i + 1}</span>
                {title}
              </span>
              <span className="ml-auto font-mono text-[11px] text-muted">{live}</span>
            </div>
            <p className="mt-3 text-xs leading-5 text-text-2">{body}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** What win rate these exits need just to break even, after costs: the one number every
 *  sniper should know before turning it on. */
export function BreakEven({ s, solUsd }: { s: SniperSettings; solUsd: number | null }) {
  const fees = useSnipeFees(s, solUsd);
  const { win, loss, need, ratio } = breakEvenOf(s, fees.pct ?? 0);
  const pct = Math.min(100, need * 100);
  const tone = pct <= 35 ? "text-positive" : pct <= 55 ? "text-warning" : "text-negative";
  return (
    <section className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex items-center gap-2 text-sm font-medium text-text">
        <Gauge size={16} strokeWidth={1.75} className="text-text-2" />
        Break-even win rate
      </div>
      <p className={`mt-3 font-mono text-4xl tabular-nums ${tone}`}>{win > 0 ? `${pct.toFixed(0)}%` : "never"}</p>
      <p className="mt-1 text-xs text-text-2">of snipes must hit take profit just to not lose money</p>
      <div className="relative mt-4 h-2 overflow-hidden rounded-full bg-surface-3">
        <span className="grow-x absolute inset-y-0 left-0 rounded-full bg-negative/60" style={{ width: `${pct}%` }} />
        <span className="absolute inset-y-0 right-0 rounded-full bg-positive/50" style={{ width: `${100 - pct}%` }} />
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-muted">
        <span>losing side</span>
        <span>winning side</span>
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-border pt-3 font-mono text-sm tabular-nums">
        <div>
          <dt className="font-sans text-[11px] text-muted">A win</dt>
          <dd className="text-positive">+{(win * 100).toFixed(0)}%</dd>
        </div>
        <div>
          <dt className="font-sans text-[11px] text-muted">A loss</dt>
          <dd className="text-negative">−{(loss * 100).toFixed(0)}%</dd>
        </div>
        <div>
          <dt className="font-sans text-[11px] text-muted">Reward : risk</dt>
          <dd className="text-text">{ratio.toFixed(2)} : 1</dd>
        </div>
      </dl>
      <p className="mt-3 text-[11px] leading-4 text-muted">
        Costs ({s.slippagePct}% each way) and network fees ({fees.pct != null ? `${fees.pct.toFixed(1)}% of a ${fees.sizeSol?.toFixed(3)} SOL snipe, buy and sell` : "Auto, usually tiny"}) come off every win and add to every loss. A higher take profit or a tighter stop lowers the bar, but fewer snipes reach a far target
      </p>
    </section>
  );
}

const STRATEGY_ICON: Record<string, typeof Shield> = { safe: ShieldCheck, balanced: Shield, aggressive: Swords, "kixo-ai": Bot };

/** The ready-made strategies as cards, with what each one does in numbers. */
export function StrategyCards({ s, update }: { s: SniperSettings; update: (p: Partial<SniperSettings>) => void }) {
  const aiOn = useFeatures().ai_autotrade;
  const active = activePreset(s);
  const list = PRESETS.filter((p) => p.key !== "kixo-ai" || aiOn);
  return (
    <section>
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-sm font-medium text-text">Strategies</h2>
        <span className="text-xs text-muted">{active ? "one click fills every rule" : "your own rules (custom)"}</span>
      </div>
      <div className={`grid gap-3 sm:grid-cols-2 ${list.length > 3 ? "xl:grid-cols-4" : "xl:grid-cols-3"}`}>
        {list.map((p) => {
          const Icon = STRATEGY_ICON[p.key] ?? Shield;
          const on = active === p.key;
          const v = { ...s, ...p.patch } as SniperSettings;
          return (
            <button
              key={p.key}
              type="button"
              onClick={() => update(p.patch)}
              aria-pressed={on}
              className={`group flex flex-col rounded-2xl border p-4 text-left transition-colors ${on ? "border-emerald/50 bg-emerald/5" : "border-border bg-surface hover:border-text/20"}`}
            >
              <div className="flex items-center gap-2.5">
                <span className={`flex size-9 items-center justify-center rounded-lg ${on ? "bg-emerald/15 text-emerald" : "bg-surface-3 text-text-2 group-hover:text-text"}`}>
                  <Icon size={18} strokeWidth={1.75} />
                </span>
                <span className="text-sm font-medium text-text">{p.label}</span>
                {on && (
                  <span className="ml-auto flex items-center gap-1 text-xs text-emerald">
                    <BadgeCheck size={14} strokeWidth={1.75} /> Active
                  </span>
                )}
              </div>
              <p className="mt-2 line-clamp-2 min-h-8 text-xs text-text-2">{p.hint}</p>
              <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-border pt-3 font-mono text-xs tabular-nums">
                <div>
                  <dt className="font-sans text-[10px] text-muted">Target</dt>
                  <dd className="text-positive">+{v.takeProfitPct}%</dd>
                </div>
                <div>
                  <dt className="font-sans text-[10px] text-muted">Stop</dt>
                  <dd className="text-negative">−{v.stopLossPct}%</dd>
                </div>
                <div>
                  <dt className="font-sans text-[10px] text-muted">{v.aiMaxDump != null ? "AI crash" : "Safety"}</dt>
                  <dd className="text-text">{v.aiMaxDump != null ? `<${v.aiMaxDump}%` : `${v.minSafety}+`}</dd>
                </div>
              </dl>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** Why launches were skipped in the last 10 minutes, the most common first. */
export function SkipReasons({ on }: { on: boolean }) {
  const scan = useSniperScan();
  const max = Math.max(1, ...scan.top.map(([, n]) => n));
  return (
    <section className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex items-baseline justify-between">
        <h2 className="flex items-center gap-2 text-sm font-medium text-text">
          <ScanSearch size={16} strokeWidth={1.75} className="text-text-2" />
          Last 10 minutes
        </h2>
        <span className={`flex items-center gap-1.5 text-xs ${on ? "text-emerald" : "text-muted"}`}>
          <span className={`size-1.5 rounded-full ${on ? "live-ring bg-emerald" : "bg-muted"}`} />
          {on ? "watching" : "off"}
        </span>
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-2 font-mono tabular-nums">
        <div>
          <dt className="font-sans text-[11px] text-muted">Checked</dt>
          <dd className="text-xl text-text">{scan.checked}</dd>
        </div>
        <div>
          <dt className="font-sans text-[11px] text-muted">Skipped</dt>
          <dd className="text-xl text-text-2">{scan.checked - scan.bought}</dd>
        </div>
        <div>
          <dt className="font-sans text-[11px] text-muted">Bought</dt>
          <dd className="text-xl text-emerald">{scan.bought}</dd>
        </div>
      </dl>
      <p className="mt-4 text-xs text-text-2">Why they were skipped</p>
      {scan.top.length === 0 ? (
        <p className="mt-2 text-xs text-muted">{on ? "Nothing checked yet. New launches arrive every few seconds" : "Turn the sniper on to see what it checks"}</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {scan.top.map(([reason, n]) => (
            <li key={reason} className="text-xs">
              <div className="flex justify-between gap-2">
                <span className="truncate text-text">{reason}</span>
                <span className="font-mono text-muted">{n}</span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3">
                <span className="grow-x block h-full rounded-full bg-warning/70" style={{ width: `${(n / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {scan.top.length > 0 && <p className="mt-3 text-[11px] text-muted">The rule at the top blocks the most coins. Loosen it to buy more often, keep it to stay safer</p>}
    </section>
  );
}

type Tip = { tone: "good" | "warn" | "bad" | "info"; title: string; body: string };
const TIP_STYLE = {
  good: { Icon: CircleCheck, cls: "text-positive" },
  warn: { Icon: TriangleAlert, cls: "text-warning" },
  bad: { Icon: ShieldAlert, cls: "text-negative" },
  info: { Icon: Lightbulb, cls: "text-cyan" },
} as const;

/** A coach that reads the rules and the results as they change, and says what to look at
 *  first. Nothing here is a promise: it is arithmetic on the user's own numbers. */
export function Coach({ s, closed, solUsd }: { s: SniperSettings; closed: SnipePosition[]; solUsd: number | null }) {
  const scan = useSniperScan();
  const fees = useSnipeFees(s, solUsd);
  const be = breakEvenOf(s, fees.pct ?? 0);
  const tips: Tip[] = [];

  if (closed.length >= 10) {
    const rate = closed.filter((p) => (pnl(p, null).sol ?? 0) > 0).length / closed.length;
    tips.push(
      rate >= be.need
        ? { tone: "good", title: `You win ${(rate * 100).toFixed(0)}%, you need ${(be.need * 100).toFixed(0)}%`, body: `Over your last ${closed.length} snipes these rules made money. Keep the size small until a few hundred snipes agree` }
        : { tone: "bad", title: `You win ${(rate * 100).toFixed(0)}%, you need ${(be.need * 100).toFixed(0)}%`, body: "These rules lose money over time. Raise the safety score, tighten the filters or test a strategy on yesterday before trading it" },
    );
  }
  if (be.win <= 0) tips.push({ tone: "bad", title: "Take profit is below your costs", body: "Even a winning snipe loses money. Raise take profit above the costs and fees" });
  else if (s.stopLossPct >= s.takeProfitPct) tips.push({ tone: "warn", title: "Your stop is as wide as your target", body: `A loss costs as much as a win pays, so more than half your snipes must win (${(be.need * 100).toFixed(0)}% here). Most snipers keep the stop smaller than the target` });
  else if (be.need > 0.55) tips.push({ tone: "warn", title: `You need ${(be.need * 100).toFixed(0)}% winners to break even`, body: "That is a high bar on new launches. A higher take profit or a tighter stop lowers it" });
  if (fees.pct != null && fees.pct > 3) tips.push({ tone: "warn", title: `Network fees take ${fees.pct.toFixed(1)}% of every snipe`, body: `Priority fee and tip are fixed SOL amounts, so they weigh more on a small buy. Pick P1 (Auto) below or snipe a bigger size` });
  if (s.minSafety < 40) tips.push({ tone: "bad", title: "Safety score under 40", body: "Most rugs score low. Below 40 the sniper buys coins that the safety checks flag" });
  if ((s.aiMaxDump != null || s.aiMinPump != null) && s.maxAgeSecs < 150) tips.push({ tone: "warn", title: "AI rules need a coin 2 minutes old", body: `Kixo AI scores a coin 2 minutes after launch, but max coin age is ${s.maxAgeSecs}s, so the AI rules can never pass. Set it to 150s or more` });
  if (s.enabled && scan.checked >= 20 && scan.bought === 0 && scan.top[0]) tips.push({ tone: "info", title: `"${scan.top[0][0]}" blocks the most coins`, body: `It skipped ${scan.top[0][1]} of ${scan.checked} launches in 10 minutes. That is the rule to loosen if you want more buys, or keep it if you want fewer rugs` });
  if (!s.trailingPct && s.takeProfitPct >= 80) tips.push({ tone: "info", title: "Try a trailing stop", body: "With a far target, a trailing stop keeps most of a run that turns around before it gets there" });
  if (!tips.length) tips.push({ tone: "good", title: "Your rules hang together", body: "Target, stop, costs and filters make sense together. Test them on yesterday to see how they would have done" });

  return (
    <section className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex items-baseline justify-between">
        <h2 className="flex items-center gap-2 text-sm font-medium text-text">
          <Lightbulb size={16} strokeWidth={1.75} className="text-text-2" />
          Coach
        </h2>
        <span className="text-xs text-muted">updates as you change a rule</span>
      </div>
      <ul className="mt-4 flex flex-col gap-3">
        {tips.slice(0, 4).map((t) => {
          const { Icon, cls } = TIP_STYLE[t.tone];
          return (
            <li key={t.title} className="row-in flex gap-3 rounded-xl border border-border bg-bg/40 p-3">
              <Icon size={16} strokeWidth={1.75} className={`mt-0.5 shrink-0 ${cls}`} />
              <span>
                <span className="block text-sm text-text">{t.title}</span>
                <span className="mt-0.5 block text-xs leading-5 text-text-2">{t.body}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const LESSONS = [
  {
    Icon: Radar,
    title: "What a sniper does",
    body: "Hundreds of coins launch on Solana every hour. A sniper watches every one of them, runs your checks in a second, and buys only the ones that pass, before most people have even seen them. Then it sells on your rules, so no trade depends on how you feel in the moment.",
  },
  {
    Icon: ShieldAlert,
    title: "Why most new coins fail",
    body: "Many launches are made to be dumped: the dev or a few wallets hold most of the supply (bundles), buy early, and sell into the first buyers. That is why the rules look at holders, the dev's share, the top 10, bundles and early buyers, and why a dev selling always blocks a buy.",
  },
  {
    Icon: Target,
    title: "Take profit and stop loss",
    body: "Take profit sells when a coin is up that much; stop loss sells when it is down that much; the time limit sells whatever is left. On new coins most snipes lose, so the wins must be bigger than the losses. The break-even win rate shows exactly how many winners your exits need.",
  },
  {
    Icon: Coins,
    title: "Fees: priority fee, tip and slippage",
    body: "A Solana trade pays a priority fee and a tip so validators include it fast. They are fixed SOL amounts, so on a small snipe they are a big share. Slippage is how far the price may move against you before the trade is refused. MEV protection avoids validators known for sandwich attacks. P1 to P3 are your saved sets of all four.",
  },
  {
    Icon: TrendingUp,
    title: "Reading your results",
    body: "Ten snipes say almost nothing; a few hundred start to. Compare your win rate with the break-even rate, look at the average win against the average loss, and check which exit sold most. Test a change on yesterday first, then run it on the demo account before real SOL.",
  },
];

/** Short lessons, one open at a time. */
export function SniperSchool() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex items-baseline justify-between">
        <h2 className="flex items-center gap-2 text-sm font-medium text-text">
          <BookOpen size={16} strokeWidth={1.75} className="text-text-2" />
          Sniper school
        </h2>
        <span className="text-xs text-muted">{LESSONS.length} short lessons</span>
      </div>
      <ol className="mt-4 flex flex-col gap-2">
        {LESSONS.map(({ Icon, title, body }, i) => {
          const on = open === i;
          return (
            <li key={title} className={`rounded-xl border transition-colors ${on ? "border-emerald/30 bg-emerald/5" : "border-border bg-bg/40"}`}>
              <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : i)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left">
                <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${on ? "bg-emerald/15 text-emerald" : "bg-surface-3 text-text-2"}`}>
                  <Icon size={16} strokeWidth={1.75} />
                </span>
                <span className="flex-1 text-sm text-text">
                  <span className="mr-2 font-mono text-xs text-muted">{i + 1}</span>
                  {title}
                </span>
                <ChevronDown size={16} strokeWidth={1.5} className={`text-muted transition-transform ${on ? "rotate-180" : ""}`} />
              </button>
              {on && <p className="menu-down px-3 pb-3 pl-14 text-xs leading-5 text-text-2">{body}</p>}
            </li>
          );
        })}
      </ol>
      <p className="mt-3 flex items-start gap-2 text-[11px] leading-4 text-muted">
        <Info size={12} strokeWidth={1.5} className="mt-0.5 shrink-0" />
        Kixo shows what your rules did and would have done. Past results do not promise future ones; new coins can lose all their value in minutes
      </p>
    </section>
  );
}
