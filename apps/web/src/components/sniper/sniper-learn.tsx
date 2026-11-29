"use client";
/* The parts of the Sniper page that teach as they show: how the sniper works with your own
   numbers in each step, what win rate your exits need to break even, the strategies side by
   side, and why launches were skipped in the last 10 minutes. */
import { BadgeCheck, Gauge, Radar, Rocket, ScanSearch, Shield, ShieldCheck, Swords, Target, Bot } from "lucide-react";
import { activePreset, PRESETS, useSniperScan, type SniperSettings } from "@/lib/sniper";
import { useFeatures } from "@/lib/features";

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
export function BreakEven({ s }: { s: SniperSettings }) {
  const cost = (s.slippagePct * 2) / 100; // costs on the way in and out
  const win = s.takeProfitPct / 100 - cost;
  const loss = s.stopLossPct / 100 + cost;
  const need = win > 0 ? loss / (win + loss) : 1;
  const ratio = loss > 0 ? win / loss : 0;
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
        Costs ({s.slippagePct}% each way) come off every win and add to every loss. A higher take profit or a tighter stop lowers the bar, but fewer snipes reach a far target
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
