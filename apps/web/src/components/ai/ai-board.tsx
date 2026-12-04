"use client";
/* The Kixo AI page, for everyone: one plain promise at the top, the four words the AI
   answers in, and four tabs that each do one thing: see the AI's picks, check a coin,
   let the AI trade, or ask it. Every number is real (gateway ai_risk.rs /ai/overview). */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useFeatures } from "@/lib/features";
import { AudioLines, Bot, Check, MessageCircle, Radar, ScanSearch, Sparkles, X } from "lucide-react";
import { GATEWAY_HTTP } from "@/lib/gateway";
import { pct, verdict, VERDICTS, type AiRisk, type Verdict } from "@/lib/ai-risk";
import { answer, type ChatReply } from "@/lib/ai-chat";
import { tokenHref } from "@/lib/open-token";
import { TokenLogo } from "@/components/token/token-bits";
import { StarButton } from "@/components/token/star-button";
import { SafetyBadge } from "@/components/token/safety-badge";
import { QuickBuy } from "@/components/trade/quick-buy";
import { useRadarFeed } from "@/components/radar/use-radar-feed";
import { Tick } from "@/components/token/tick";
import { TokenCard } from "@/components/radar/token-card";
import { fromMarket } from "@/components/radar/radar-board";
import { TradeLink } from "@/components/token/trade-link";
import { useNow } from "@/components/radar/use-radar-feed";
import { AiChatPanel } from "./ai-chat-panel";
import { CopyAiCard } from "./copy-ai-card";
import { VoiceAgentTab } from "@/components/agent/voice-agent-tab";

type Group = { coins: number; dumped: number | null; doubled: number | null };
/** A coin the AI scored, with where it is now against the price at the call (1 = unchanged). */
type Pick = {
  mint: string;
  symbol: string | null;
  name: string | null;
  image: string | null;
  mc_usd: number | null;
  holders?: number | null;
  launchpad?: string | null;
  now_x?: number | null;
  peak_x?: number | null;
  low_x?: number | null;
  /** A second-look pick: why, the minute it was picked, its chance of +50% before -25%,
   *  and true once +50% came. */
  why?: string[];
  ck?: number;
  win?: number;
  hit?: boolean | null;
  dump: number;
  pump: number;
  at: number;
};
type Call = { mint: string; symbol: string; at: number; dump: number; pump: number; dumped: boolean; doubled: boolean; low_x: number; high_x: number };
type Target = { base_rate: number; auc: number; top10pct_rate: number; bottom10pct_rate: number };
type Overview = {
  on: boolean;
  service?: boolean;
  scored_1h?: number;
  waiting?: number;
  riskiest?: Pick[];
  best?: Pick[];
  latest?: Pick[];
  worth?: Pick[];
  strong?: { mint: string }[];
  ck_record?: { picks: number; hit_target: number; hit_stop: number; avg_result: number | null; ready: boolean };
  calls?: Call[];
  track?: { window_h: number; all: Group; high_dump: Group; low_dump: Group; high_pump: Group };
  model?: { trained: string | null; coins: number | null; targets: { dump: Target; pump: Target } | null; backtest?: Record<string, { trades: number }>; checkpoint?: CkModel | null } | null;
};

/** What the second-look model proved on days it never saw (train_checkpoint.py). */
type CkSummary = { trades: number; win_rate?: number; avg_return?: number };
type CkModel = { pick: { line: number; top: number; search: CkSummary; check: CkSummary } | null; every_alive_coin?: { search: CkSummary; check: CkSummary }; proven: boolean; test_coins?: number };

type Tab = "picks" | "check" | "auto" | "ask" | "voice";
const TABS: { key: Tab; label: string; icon: typeof Sparkles }[] = [
  { key: "picks", label: "AI picks", icon: Sparkles },
  { key: "check", label: "Check a coin", icon: ScanSearch },
  { key: "auto", label: "Auto trade", icon: Bot },
  { key: "ask", label: "Ask AI", icon: MessageCircle },
  { key: "voice", label: "Voice agent", icon: AudioLines },
];

const POLL_MS = 4_000;
const riskOf = (p: { dump: number; pump: number; at: number }): AiRisk => ({ dump: p.dump, pump: p.pump, trades: 0, at: p.at });

export function AiBoard() {
  const feats = useFeatures();
  const aiAuto = feats.ai_autotrade;
  const tabs = TABS.filter((t) => t.key !== "voice" || feats.voice_agent);
  const [data, setData] = useState<Overview | null>(null);
  const [failed, setFailed] = useState(false);
  // /ai?tab=voice (the agent's settings link) opens that tab.
  const want = useSearchParams().get("tab");
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.key === want) ? (want as Tab) : "picks");

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const r = await fetch(`${GATEWAY_HTTP}/ai/overview`, { cache: "no-store" });
        const v = (await r.json()) as Overview;
        if (!stop) {
          setData(v);
          setFailed(false);
        }
      } catch {
        if (!stop) setFailed(true);
      }
    };
    void load();
    const id = setInterval(load, POLL_MS);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, []);

  if (data && !data.on) return <p className="py-20 text-center text-sm text-text-2">Kixo AI is switched off right now</p>;

  return (
    <section className="flex w-full flex-col gap-4">
      <CommandBar data={data} failed={failed} />

      {/* One thing at a time */}
      <div className="no-scrollbar -mx-4 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0" role="tablist" aria-label="Kixo AI">
        {tabs.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`-mb-px flex h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm whitespace-nowrap transition-colors ${
              tab === key ? "border-emerald text-text" : "border-transparent text-text-2 hover:text-text"
            }`}
          >
            <Icon size={16} strokeWidth={1.5} />
            {label}
            {key === "auto" && !aiAuto && <span className="font-mono text-xs text-cyan">Soon</span>}
          </button>
        ))}
      </div>

      {tab === "picks" && <Picks data={data} />}
      {tab === "check" && <CheckCoin />}
      {tab === "auto" && <CopyAiCard />}
      {tab === "ask" && <AiChatPanel overview={data} />}
      {tab === "voice" && feats.voice_agent && <VoiceAgentTab />}
    </section>
  );
}

/** The command bar: what the AI is doing right now in figures, why to trust it, and the
 *  four words it answers in. */
function CommandBar({ data, failed }: { data: Overview | null; failed: boolean }) {
  const tr = data?.track;
  const live = data?.service && !failed;
  const latest = data?.latest ?? [];
  const good = latest.filter((p) => verdict(riskOf(p)).key === "good").length;
  const danger = latest.filter((p) => verdict(riskOf(p)).key === "danger").length;
  const dangerTrue = tr && tr.high_dump.coins >= 20 ? tr.high_dump.dumped : null;
  return (
    <div className="rounded-2xl border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-4 px-5 py-4">
        <div className="flex items-center gap-3">
          <span className={`grid size-11 place-items-center rounded-xl ${live ? "bg-emerald/12 text-emerald" : "bg-surface-3 text-text-2"}`}>
            <Sparkles size={22} strokeWidth={1.75} />
          </span>
          <div>
            <h1 className="text-lg font-medium text-text">Kixo AI</h1>
            <p className={`mt-0.5 flex items-center gap-1.5 text-xs ${live ? "text-emerald" : failed ? "text-negative" : "text-muted"}`}>
              <span className={`size-1.5 rounded-full ${live ? "live-ring bg-emerald" : failed ? "bg-negative" : "bg-muted"}`} />
              {live ? "Watching every new coin" : failed ? "Offline" : "Starting"}
            </p>
          </div>
        </div>
        <dl className="grid w-full grid-cols-3 gap-x-4 gap-y-3 sm:flex sm:w-auto sm:flex-1 sm:flex-wrap sm:items-center sm:gap-x-8">
          <Kpi label="Scored, last hour" value={data?.scored_1h != null ? data.scored_1h.toLocaleString() : "—"} />
          <Kpi label="Being watched" value={data?.waiting != null ? String(data.waiting) : "—"} sub="first 2 minutes" />
          <Kpi label="Good odds" value={String(good)} sub="last 30 min" tone={good ? "text-positive" : "text-text"} />
          <Kpi label="Danger" value={String(danger)} sub="last 30 min" tone={danger ? "text-negative" : "text-text"} />
          {dangerTrue != null && tr && <Kpi label="Danger came true" value={pct(dangerTrue)} sub={`normally ${pct(tr.all.dumped ?? 0)}`} tone="text-negative" />}
        </dl>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-5 py-2.5 text-xs text-text-2">
        <span>Judges every new Solana coin from its first 2 minutes, in one word:</span>
        {(Object.keys(VERDICTS) as Verdict["key"][]).map((k) => (
          <span key={k} className="flex items-center gap-1.5" title={VERDICTS[k].sentence}>
            <span className={`size-1.5 rounded-full ${VERDICTS[k].dot}`} />
            <span className="text-text">{VERDICTS[k].label}</span>
            <span className="hidden text-muted xl:inline">{VERDICTS[k].sentence.toLowerCase()}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function Kpi({ label, value, sub, tone = "text-text" }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="min-w-24">
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className={`font-mono text-base tabular-nums whitespace-nowrap ${tone}`}>{value}</dd>
      {sub && <p className="text-[10px] text-muted">{sub}</p>}
    </div>
  );
}

function ago(now: number, at: number) {
  if (!now) return "";
  const s = Math.max(0, Math.round(now / 1000 - at));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`;
}

const signedPct = (v: number) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}%`;
/** Change since the call, as a signed percent. */
const since = (x: number | null | undefined) => (x == null ? null : (x - 1) * 100);
const pctText = (v: number | null) => (v == null ? "—" : `${v >= 0 ? "+" : ""}${Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)}%`);
const pctTone = (v: number | null) => (v == null ? "text-muted" : v >= 0 ? "text-positive" : "text-negative");
const money = (v: number | null | undefined) => (v == null ? "—" : v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`);

/** Tab 1: the live feed of every coin the AI judged, the second-look picks, and its record. */
function Picks({ data }: { data: Overview | null }) {
  const now = useNow();
  // Until the first answer the order is not known (picks go above the feed when there are
  // any), so placeholders hold the space instead of blocks appearing and pushing others.
  if (!data)
    return (
      <div role="status" aria-label="Loading Kixo AI" className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="skel h-[560px] rounded-2xl" />
        <div className="flex flex-col gap-4">
          <div className="skel h-[220px] rounded-2xl" />
          <div className="skel h-[320px] rounded-2xl" />
        </div>
      </div>
    );
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex min-w-0 flex-col gap-4">
        {(data?.worth?.length ?? 0) > 0 && <SecondLook picks={data?.worth} now={now} record={data} />}
        <LiveFeed data={data} now={now} />
        {(data?.worth?.length ?? 0) === 0 && <SecondLook picks={data?.worth} now={now} record={data} />}
        <StrongNow mints={data?.strong?.map((s) => s.mint)} />
      </div>
      <aside className="flex flex-col gap-4">
        <TrackRecord data={data} />
        <Calls calls={data?.calls} now={now} />
        <p className="text-[11px] leading-4 text-muted">Kixo AI can be wrong and most new memecoins go to zero. These are coins worth a closer look, not a promise. Not financial advice</p>
      </aside>
    </div>
  );
}

type FeedFilter = "all" | "good" | "danger" | "careful";

/** Every coin the AI scored in the last 30 minutes, newest first, with its word, both
 *  chances as bars and what the price did since. */
function LiveFeed({ data, now }: { data: Overview | null; now: number }) {
  const [filter, setFilter] = useState<FeedFilter>("all");
  const all = data?.latest;
  const rows = (all ?? []).filter((p) => filter === "all" || verdict(riskOf(p)).key === filter);
  const count = (k: FeedFilter) => (all ?? []).filter((p) => k === "all" || verdict(riskOf(p)).key === k).length;
  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2.5">
          <Radar size={16} strokeWidth={1.75} className="text-emerald" />
          <span className="text-sm font-medium text-text">Live AI feed</span>
          <span className="flex items-center gap-1.5 text-xs text-emerald">
            <span className="live-ring size-1.5 rounded-full bg-emerald" />
            live
          </span>
          <span className="hidden text-xs text-muted sm:inline">every coin it judged, newest first</span>
        </div>
        <div className="flex rounded-lg border border-border p-0.5" role="group" aria-label="Show">
          {(
            [
              ["all", "All"],
              ["good", "Good odds"],
              ["careful", "Careful"],
              ["danger", "Danger"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={`flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors ${filter === k ? "bg-surface-3 text-text" : "text-muted hover:text-text"}`}>
              {label}
              <span className="font-mono text-[10px] text-muted">{count(k)}</span>
            </button>
          ))}
        </div>
      </div>
      {!all ? (
        <p className="px-6 py-14 text-center text-sm text-muted">Loading</p>
      ) : rows.length === 0 ? (
        <p className="px-6 py-14 text-center text-sm text-muted">{filter === "all" ? "Waiting for coins to reach 2 minutes. The AI judges each one then" : "No coin with this word in the last 30 minutes"}</p>
      ) : (
        <div className="max-h-[560px] overflow-auto">
          <table className="w-full min-w-180 text-sm whitespace-nowrap">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr className="h-9 border-b border-border text-left text-[11px] text-muted">
                <th className="pl-4 font-normal">Coin</th>
                <th className="px-3 font-normal">Kixo AI says</th>
                <th className="px-3 font-normal">Crash risk</th>
                <th className="px-3 font-normal">2x chance</th>
                <th className="px-3 text-right font-normal">MC</th>
                <th className="px-3 text-right font-normal">Since call</th>
                <th className="px-3 text-right font-normal">Peak</th>
                <th className="pr-4" />
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const v = verdict(riskOf(p));
                const ch = since(p.now_x);
                const peak = since(p.peak_x);
                // Under a minute since the call and no move yet: nothing to show.
                const fresh = now > 0 && now / 1000 - p.at < 60 && Math.abs(ch ?? 0) < 0.05;
                return (
                  <tr key={p.mint} className={`row-in h-12 border-b border-border last:border-0 hover:bg-surface-2 ${v.key === "good" ? "bg-positive/5" : ""}`}>
                    <td className="pl-4">
                      <Link href={tokenHref(p.mint)} className="flex items-center gap-2.5">
                        <TokenLogo src={p.image} symbol={p.symbol ?? "?"} size={26} />
                        <span className="flex flex-col leading-4">
                          <span className="max-w-32 truncate text-text hover:text-cyan">{p.symbol || p.mint.slice(0, 6)}</span>
                          <span className="text-[10px] text-muted">
                            {p.launchpad ?? "new"} · {ago(now, p.at)} ago
                          </span>
                        </span>
                      </Link>
                    </td>
                    <td className="px-3">
                      <span className={`inline-flex h-6 items-center rounded-full border px-2.5 text-xs ${v.className}`}>{v.label}</span>
                    </td>
                    <td className="px-3">
                      <Meter value={p.dump} tone={p.dump >= 0.4 ? "bg-negative" : p.dump >= 0.2 ? "bg-warning" : "bg-text-2/50"} />
                    </td>
                    <td className="px-3">
                      <Meter value={p.pump} tone={p.pump >= 0.15 ? "bg-positive" : "bg-text-2/50"} />
                    </td>
                    <td className="px-3 text-right font-mono text-xs text-text-2">{money(p.mc_usd)}</td>
                    <td className={`px-3 text-right font-mono text-xs ${fresh ? "text-muted" : pctTone(ch)}`}>
                      {fresh ? "just called" : <Tick value={ch}>{pctText(ch)}</Tick>}
                    </td>
                    <td className={`px-3 text-right font-mono text-xs ${pctTone(peak)}`}>{pctText(peak)}</td>
                    <td className="pr-4 text-right">
                      <TradeLink mint={p.mint} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** A chance as a short bar with its number. */
function Meter({ value, tone }: { value: number; tone: string }) {
  return (
    <span className="flex items-center gap-2">
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-3">
        <span className={`grow-x block h-full rounded-full ${tone}`} style={{ width: `${Math.max(2, Math.min(100, value * 100))}%` }} />
      </span>
      <span className="w-9 font-mono text-xs text-text-2">{pct(value)}</span>
    </span>
  );
}

/** The second look: coins re-checked at 5, 15 or 30 minutes and picked, as compact cards
 *  that stay even after the coin leaves the radar, with the reasons. */
function SecondLook({ picks, now, record }: { picks?: Pick[]; now: number; record: Overview | null }) {
  const m = record?.model?.checkpoint;
  const live = record?.ck_record;
  return (
    <section className="rounded-2xl border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2.5">
          <Sparkles size={16} strokeWidth={1.75} className="text-positive" />
          <span className="text-sm font-medium text-text">AI picks: second look</span>
          <span className="font-mono text-xs text-muted">{picks?.length ?? 0}</span>
        </div>
        <span className="text-xs text-muted">re-checked at 5, 15 or 30 min: the best chance of +50% before −25%</span>
      </div>
      {!picks ? (
        <p className="px-6 py-10 text-center text-sm text-muted">Loading</p>
      ) : picks.length === 0 ? (
        <p className="px-4 py-4 text-sm text-muted">{m && !m.proven ? "Being rebuilt. The second look keeps checking coins in the background, but its picks are hidden until it proves on days it never saw that they make money after fees" : "No coin passed the second look in the last hour. It only picks when the tested odds are there"}</p>
      ) : (
        <div className="grid gap-px bg-border sm:grid-cols-2">
          {picks.map((p) => {
            const ch = since(p.now_x);
            const peak = since(p.peak_x);
            return (
              <div key={p.mint} className="coin-in flex flex-col gap-3 bg-surface p-4">
                <div className="flex items-center gap-3">
                  <TokenLogo src={p.image} symbol={p.symbol ?? "?"} size={36} />
                  <div className="min-w-0 flex-1">
                    <Link href={tokenHref(p.mint)} className="block truncate text-sm text-text hover:text-cyan">
                      {p.symbol || p.mint.slice(0, 6)}
                    </Link>
                    <p className="font-mono text-[11px] text-muted">
                      picked at {Math.round((p.ck ?? 0) / 60)}m · {ago(now, p.at)} ago · {money(p.mc_usd)}
                    </p>
                  </div>
                  <span className="rounded-full border border-positive/40 bg-positive/10 px-2.5 py-0.5 font-mono text-xs text-positive">{Math.round((p.win ?? 0) * 100)}%</span>
                </div>
                <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border font-mono text-xs tabular-nums">
                  <div className="bg-surface px-3 py-1.5">
                    <span className="block font-sans text-[10px] text-muted">Since pick</span>
                    <Tick value={ch} className={pctTone(ch)}>
                      {pctText(ch)}
                    </Tick>
                  </div>
                  <div className="bg-surface px-3 py-1.5">
                    <span className="block font-sans text-[10px] text-muted">Best since</span>
                    <span className={pctTone(peak)}>{pctText(peak)}</span>
                  </div>
                </div>
                {p.why && (
                  <ul className="flex flex-col gap-1 text-[11px] text-text-2">
                    {p.why.slice(1, 5).map((w) => (
                      <li key={w} className="flex items-center gap-1.5">
                        <Check size={11} strokeWidth={2} className="shrink-0 text-positive" />
                        {w}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex items-center gap-2">
                  <QuickBuy mint={p.mint} symbol={p.symbol ?? ""} />
                  <TradeLink mint={p.mint} />
                </div>
              </div>
            );
          })}
        </div>
      )}
      {m?.pick && (
        <p className="border-t border-border px-4 py-2.5 text-[11px] leading-4 text-muted">
          On days it never saw, picks reached +50% before −25% {((m.pick.check.win_rate ?? 0) * 100).toFixed(0)}% of the time (every coin: {((m.every_alive_coin?.check.win_rate ?? 0) * 100).toFixed(0)}%), {signedPct(m.pick.check.avg_return ?? 0)} a trade after fees.
          {live && live.picks > 0 && ` Live, 24 h: ${live.picks} picks, ${live.hit_target} reached +50%, ${live.hit_stop} fell 25% first${live.avg_result != null ? `, ${signedPct(live.avg_result)} average` : ""}.`}
          {!m.proven && " Not yet proven to make money after fees: coins to study, not to buy blindly"}
        </p>
      )}
    </section>
  );
}

/** How often the AI's words came true in the last 24 hours, against every coin. */
function TrackRecord({ data }: { data: Overview | null }) {
  const tr = data?.track;
  if (!tr) return null;
  const rows = [
    { label: "Said Danger, it crashed", hit: tr.high_dump.dumped, base: tr.all.dumped, n: tr.high_dump.coins, tone: "bg-negative" },
    { label: "Said low crash risk, it crashed", hit: tr.low_dump.dumped, base: tr.all.dumped, n: tr.low_dump.coins, tone: "bg-text-2" },
    { label: "Said 2x chance 20%+, it doubled", hit: tr.high_pump.doubled, base: tr.all.doubled, n: tr.high_pump.coins, tone: "bg-positive" },
  ];
  return (
    <section className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-medium text-text">Track record</h2>
        <span className="font-mono text-xs text-muted">24 h · {tr.all.coins.toLocaleString()} coins</span>
      </div>
      <ul className="mt-4 flex flex-col gap-4">
        {rows.map((r) => (
          <li key={r.label}>
            <div className="flex items-baseline justify-between text-xs">
              <span className="text-text-2">{r.label}</span>
              <span className="font-mono text-text">{r.hit != null ? pct(r.hit) : "—"}</span>
            </div>
            <div className="relative mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
              <span className={`grow-x absolute inset-y-0 left-0 rounded-full ${r.tone}`} style={{ width: `${(r.hit ?? 0) * 100}%` }} />
              {r.base != null && <span className="absolute inset-y-0 w-0.5 bg-text" style={{ left: `${r.base * 100}%` }} title="Every coin" />}
            </div>
            <p className="mt-1 font-mono text-[10px] text-muted">
              every coin {r.base != null ? pct(r.base) : "—"} · {r.n.toLocaleString()} calls
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Established memecoins that look strong right now (the same check as the AI chat's
 *  best coins: real liquidity, organic trading, no mint authority, spread holders, a
 *  rising hour), as the same coin cards. */
function StrongNow({ mints }: { mints?: string[] }) {
  const feed = useRadarFeed();
  const now = useNow();
  const cards = (mints ?? []).map((m) => feed.markets[m]).filter((m): m is NonNullable<typeof m> => !!m);
  if (!mints || cards.length === 0) return null;
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-cyan" aria-hidden="true" />
          <h2 className="text-base font-medium text-text">Strong right now</h2>
          <span className="font-mono text-xs text-muted">{cards.length}</span>
        </div>
        <p className="text-xs text-muted">Older memecoins with real liquidity, organic trading and a rising hour</p>
      </div>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {cards.map((m) => (
          <div key={m.mint} className="coin-in min-w-0">
            <TokenCard token={fromMarket(m)} alt={m} smart={feed.smart[m.mint] ?? 0} checks={[]} lowerRisk={false} original={null} sameSymbol={0} xShare={null} now={now} repeated={false} />
          </div>
        ))}
      </div>
    </section>
  );
}

/** The AI's recent strong calls, each checked one hour later, in plain words: what it said,
 *  how low and how high the coin went in the next hour, and whether the call came true. */
function Calls({ calls, now }: { calls?: Call[]; now: number }) {
  const list = (calls ?? []).filter((c) => c.dump >= 0.4 || verdict(riskOf(c)).key === "good");
  const danger = list.filter((c) => c.dump >= 0.4);
  const good = list.filter((c) => c.dump < 0.4);
  const right = (c: Call) => (c.dump >= 0.4 ? c.dumped : c.doubled);
  // Cut toward zero, so a fall of 69.6% reads −69% (not −70%, which would look like a hit).
  const move = (x: number) => {
    const v = Math.trunc((x - 1) * 100);
    return v === 0 ? "0%" : `${v > 0 ? "+" : "−"}${Math.abs(v)}%`;
  };
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-sm font-medium text-text">Was the AI right?</h2>
        <p className="mt-0.5 text-xs text-muted">Its strong calls, checked one hour later</p>
      </div>

      {list.length > 0 && (
        <div className="flex flex-col gap-3 border-b border-border px-4 py-3">
          {danger.length > 0 && <Score label="Danger calls" right={danger.filter(right).length} of={danger.length} tone="bg-negative" />}
          {good.length > 0 && <Score label="Good odds calls" right={good.filter(right).length} of={good.length} tone="bg-positive" />}
          <p className="text-[11px] leading-4 text-muted">
            <span className="text-negative">Danger</span> is right when the coin fell 70% or more within the hour. <span className="text-positive">Good odds</span> is right when it doubled
          </p>
        </div>
      )}

      {list.length === 0 ? (
        <p className="px-6 py-10 text-center text-sm text-muted">Calls show here one hour after the AI makes them</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {list.map((c) => {
            const isDanger = c.dump >= 0.4;
            const ok = right(c);
            return (
              <li key={`${c.mint}${c.at}`} className="flex items-center gap-3 px-4 py-2.5">
                <span className={`grid size-7 shrink-0 place-items-center rounded-full ${ok ? "bg-positive/15 text-positive" : "bg-negative/10 text-negative"}`}>
                  {ok ? <Check size={14} strokeWidth={2} /> : <X size={14} strokeWidth={2} />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Link href={tokenHref(c.mint)} className="truncate text-sm text-text hover:text-cyan">
                      {c.symbol || c.mint.slice(0, 6)}
                    </Link>
                    <span className={`shrink-0 rounded-full border px-1.5 text-[10px] ${isDanger ? "border-negative/40 text-negative" : "border-positive/40 text-positive"}`}>said {isDanger ? "Danger" : "Good odds"}</span>
                  </div>
                  <p className="mt-0.5 font-mono text-[11px] text-muted">
                    next hour: low <span className={c.low_x < 1 ? "text-negative" : "text-text-2"}>{move(c.low_x)}</span> · high <span className={c.high_x > 1 ? "text-positive" : "text-text-2"}>{move(c.high_x)}</span> · {ago(now, c.at)} ago
                  </p>
                </div>
                <span className={`shrink-0 text-xs font-medium ${ok ? "text-positive" : "text-negative"}`}>{ok ? "Right" : "Wrong"}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Score({ label, right, of, tone }: { label: string; right: number; of: number; tone: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-text-2">{label}</span>
        <span className="font-mono text-text">
          {right} of {of} right
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
        <span className={`grow-x block h-full rounded-full ${tone}`} style={{ width: `${(right / of) * 100}%` }} />
      </div>
    </div>
  );
}

/** Tab 2: paste a coin, get one clear answer with the reasons and the actions. */
function CheckCoin() {
  const feed = useRadarFeed();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<ChatReply | null>(null);

  const check = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!q.trim() || busy) return;
    setBusy(true);
    const r = await answer(q.trim(), { tokens: feed.tokens, overview: null });
    setRes(r);
    setBusy(false);
  };

  const coin = res?.coins?.[0] ?? null;
  const v = coin?.risk ? verdict(coin.risk) : null;
  const reasons = (res?.text ?? []).filter((l) => !l.startsWith("Kixo AI says"));

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={check} className="flex gap-2">
        <label className="flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-xl border border-border bg-surface px-4 focus-within:border-emerald/50">
          <ScanSearch size={18} strokeWidth={1.5} className="shrink-0 text-muted" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Paste a coin address, or type $SYMBOL"
            aria-label="Coin to check"
            className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-muted"
          />
        </label>
        <button type="submit" disabled={busy || !q.trim()} className="h-12 shrink-0 rounded-xl bg-text px-5 text-sm font-medium text-bg transition-opacity disabled:opacity-50">
          {busy ? "Checking" : "Check"}
        </button>
      </form>

      {!res ? (
        <p className="rounded-xl border border-dashed border-border px-6 py-10 text-center text-sm text-muted">
          Paste any Solana coin. New coins get Kixo AI&apos;s word, older ones Kixo&apos;s safety score, each with the reasons
        </p>
      ) : !coin ? (
        <div className="rounded-xl border border-border bg-surface px-5 py-4 text-sm text-text-2">
          {res.text.map((l, i) => (
            <p key={i}>{l}</p>
          ))}
        </div>
      ) : (
        <section className="rounded-xl border border-border bg-surface">
          <div className="flex flex-wrap items-center gap-4 border-b border-border px-5 py-4">
            <TokenLogo src={coin.image} symbol={coin.symbol} size={48} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-lg text-text">{coin.symbol}</div>
              {coin.line && <div className="font-mono text-xs text-muted">{coin.line}</div>}
            </div>
            {v ? (
              <div className="flex flex-col items-start gap-1 sm:items-end">
                <span className={`inline-flex h-9 items-center rounded-full border px-4 text-base font-medium ${v.className}`}>{v.label}</span>
                <span className="text-xs text-text-2">{v.sentence}</span>
              </div>
            ) : coin.safety ? (
              <div className="flex flex-col items-start gap-1 sm:items-end">
                <span className="flex items-center gap-2 text-sm text-text-2">
                  Safety score <SafetyBadge safety={coin.safety} size="md" align="right" />
                </span>
                <span className="text-xs text-muted">
                  {coin.safety.level === "higher" ? "Fewer red flags" : coin.safety.level === "medium" ? "Some red flags" : "Many red flags"}. Not a guarantee
                </span>
              </div>
            ) : (
              <span className="text-sm text-muted">No AI word yet</span>
            )}
          </div>
          <ul className="flex flex-col gap-2 px-5 py-4 text-sm leading-6 text-text-2">
            {reasons.map((l, i) => (
              <li key={i} className="flex gap-2">
                <span className="mt-2.5 h-1 w-1 shrink-0 rounded-full bg-muted" />
                {l}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
            <Link href={tokenHref(coin.mint)} className="flex h-9 items-center rounded-lg border border-border px-3 text-sm text-text transition-colors hover:bg-surface-2">
              Open chart
            </Link>
            <QuickBuy mint={coin.mint} symbol={coin.symbol} />
            <StarButton mint={coin.mint} size={16} />
          </div>
        </section>
      )}
    </div>
  );
}
