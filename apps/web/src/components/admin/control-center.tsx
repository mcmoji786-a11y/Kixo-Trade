"use client";
/* Admin, Control center: every feature with one control (On, Maintenance or Off) that
   applies at once, grouped and searchable, and the emergency stop for all trading.
   Maintenance keeps a feature in the menu but shows "being upgraded" on its page and
   pauses its calls; Off hides it. Turning real money on still needs the owner's code;
   turning anything off never does. Every change goes to the audit log (gateway). */
import { useMemo, useState } from "react";
import { AlertOctagon, Loader2, Play, Search, Wrench } from "lucide-react";
import { adminFetch, OwnerNeeded } from "@/lib/admin";
import { FEATURE_LIST, type Features } from "@/lib/features";
import { OwnerUnlock } from "./platform-admin";

type State = "on" | "maintenance" | "off";

const GROUPS: { name: string; keys: string[] }[] = [
  { name: "Markets", keys: ["discover", "radar", "trade_page", "chart_marks", "tv_chart", "onchain_top", "news", "x_tracker", "kol_tracker"] },
  { name: "Trading", keys: ["real_trading", "quick_buy", "demo", "demo_orders", "sniper", "sniper_backtest", "grid_trading", "copy_trading", "rug_exit", "loss_limit", "kixo_sender", "strategy_library"] },
  { name: "Kixo AI", keys: ["ai_risk", "ai_early", "shield", "kixo_pay", "wallet_scan", "ai_analysis", "ai_alerts", "ai_chat", "ai_autotrade", "auto_wallet", "safety_score", "danger_warning", "dev_record", "dev_api", "voice_agent"] },
  { name: "Wallets and money", keys: ["kixo_wallet", "wallet_deposits", "card_deposits", "wallet_monitor", "wallet_tracker", "wallet_labels", "smart_money", "portfolio", "pnl_calendar"] },
  { name: "Community", keys: ["social", "posts", "messages", "callouts", "profile_setup", "competition", "share_cards", "coin_share", "replay", "replay_share", "achievements", "weekly_recap"] },
  { name: "Growth and alerts", keys: ["rewards", "referrals", "price_alerts", "milestone_alerts", "alert_delivery", "notes", "tour"] },
  { name: "Accounts and help", keys: ["accounts", "settings", "support", "live_chat"] },
  { name: "Engine", keys: ["helius_saver", "db_cleanup"] },
];
const RISKY = new Set(["real_trading", "wallet_deposits", "kixo_wallet", "accounts", "kixo_sender"]);

function stateOf(f: Features, key: string): State {
  if ((f.maintenance_features ?? []).includes(key)) return "maintenance";
  return (f as unknown as Record<string, unknown>)[key] ? "on" : "off";
}

export function ControlCenter({ live, onSaved }: { live: Features; onSaved: (f: Features) => void }) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState<string>("All");
  const [busy, setBusy] = useState<string | null>(null);
  const [needOwner, setNeedOwner] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const all = useMemo(() => {
    const known = new Set(GROUPS.flatMap((g) => g.keys));
    const extra = FEATURE_LIST.filter((x) => !known.has(x.key as string)).map((x) => x.key as string);
    return [...GROUPS, ...(extra.length ? [{ name: "Other", keys: extra }] : [])];
  }, []);
  const byKey = useMemo(() => new Map(FEATURE_LIST.map((x) => [x.key as string, x])), []);
  const counts = useMemo(() => {
    const c = { on: 0, maintenance: 0, off: 0 };
    for (const x of FEATURE_LIST) c[stateOf(live, x.key as string)] += 1;
    return c;
  }, [live]);

  const apply = async (key: string, to: State) => {
    if (stateOf(live, key) === to) return;
    if (to === "off" && RISKY.has(key) && !confirm(`Turn ${byKey.get(key)?.label ?? key} off for everyone?`)) return;
    setBusy(key);
    setMsg(null);
    const maint = new Set(live.maintenance_features ?? []);
    if (to === "maintenance") maint.add(key);
    else maint.delete(key);
    const next = { ...live, [key]: to !== "off", maintenance_features: [...maint] } as Features;
    try {
      const out = await adminFetch<Features>("/admin/features", { method: "PUT", body: next });
      onSaved(out);
      setNeedOwner(false);
      setMsg({ ok: true, text: `${byKey.get(key)?.label ?? key}: ${to === "on" ? "on" : to === "off" ? "off" : "under maintenance"}. Every visitor gets it within a minute` });
    } catch (e) {
      if (e instanceof OwnerNeeded) setNeedOwner(true);
      else setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  const term = q.trim().toLowerCase();
  const shown = all
    .filter((g) => group === "All" || g.name === group)
    .map((g) => ({
      ...g,
      keys: g.keys.filter((k) => byKey.has(k) && (!term || `${byKey.get(k)!.label} ${byKey.get(k)!.hint} ${k}`.toLowerCase().includes(term))),
    }))
    .filter((g) => g.keys.length);

  return (
    <div className="flex flex-col gap-4">
      <EmergencyCard live={live} onSaved={onSaved} />

      <div className="rounded-2xl border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-4">
          <div>
            <h2 className="text-base font-medium text-text">Every feature</h2>
            <p className="mt-0.5 text-xs text-text-2">
              <span className="text-positive">{counts.on} on</span> · <span className="text-warning">{counts.maintenance} in maintenance</span> · <span className="text-muted">{counts.off} off</span>
            </p>
          </div>
          <label className="ml-auto flex h-9 w-64 max-w-full items-center gap-2 rounded-lg border border-border bg-bg px-3 focus-within:border-emerald/50">
            <Search size={14} strokeWidth={1.75} className="text-muted" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a feature" className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-muted" />
          </label>
        </div>
        <div className="no-scrollbar flex gap-1 overflow-x-auto border-b border-border px-3 py-2">
          {["All", ...all.map((g) => g.name)].map((g) => (
            <button key={g} type="button" onClick={() => setGroup(g)} aria-pressed={group === g} className={`h-8 shrink-0 rounded-lg px-3 text-xs transition-colors ${group === g ? "bg-surface-3 text-text" : "text-text-2 hover:text-text"}`}>
              {g}
            </button>
          ))}
        </div>
        {needOwner && (
          <div className="border-b border-border px-5 py-3">
            <p className="mb-2 text-xs text-warning">Turning real money on needs the owner code. Unlock, then click again</p>
            <OwnerUnlock compact />
          </div>
        )}
        {msg && <p className={`border-b border-border px-5 py-2 text-xs ${msg.ok ? "text-positive" : "text-negative"}`}>{msg.text}</p>}
        {shown.map((g) => (
          <section key={g.name}>
            <h3 className="bg-bg/40 px-5 py-2 text-[11px] text-muted">{g.name}</h3>
            <ul className="divide-y divide-border">
              {g.keys.map((k) => {
                const x = byKey.get(k)!;
                const st = stateOf(live, k);
                return (
                  <li key={k} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:gap-4">
                    <span className={`hidden size-2 shrink-0 rounded-full sm:block ${st === "on" ? "bg-positive" : st === "maintenance" ? "bg-warning" : "bg-text-2/40"}`} aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-text">
                        {x.label}
                        {RISKY.has(k) && <span className="ml-2 text-[11px] text-warning">money</span>}
                      </p>
                      <p className="line-clamp-1 text-xs text-text-2" title={x.hint}>
                        {x.hint}
                      </p>
                    </div>
                    <Segmented state={st} busy={busy === k} onPick={(to) => void apply(k, to)} />
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {shown.length === 0 && <p className="px-5 py-10 text-center text-sm text-text-2">No feature matches</p>}
      </div>
    </div>
  );
}

function Segmented({ state, busy, onPick }: { state: State; busy: boolean; onPick: (s: State) => void }) {
  const opt: [State, string, string][] = [
    ["on", "On", "bg-positive/15 text-positive"],
    ["maintenance", "Maintenance", "bg-warning/15 text-warning"],
    ["off", "Off", "bg-surface-3 text-text"],
  ];
  return (
    <div className="flex shrink-0 items-center gap-1 rounded-lg border border-border p-0.5" role="radiogroup" aria-label="State">
      {opt.map(([v, label, on]) => (
        <button key={v} type="button" role="radio" aria-checked={state === v} disabled={busy} onClick={() => onPick(v)} className={`flex h-7 items-center gap-1 rounded-md px-2.5 text-xs transition-colors disabled:opacity-60 ${state === v ? on : "text-text-2 hover:text-text"}`}>
          {label}
        </button>
      ))}
      {busy && <Loader2 size={13} className="mx-1 animate-spin text-muted" />}
    </div>
  );
}

/** One button to stop every switch that moves money or places orders, and to resume. */
function EmergencyCard({ live, onSaved }: { live: Features; onSaved: (f: Features) => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const halted = (live.halted ?? []).length > 0;
  const go = async (halt: boolean) => {
    if (halt && !confirm("Stop all trading now? Real trades, orders, the sniper, copy and grid trading, auto-trade and deposits turn off for everyone.")) return;
    setBusy(true);
    setNote(null);
    try {
      const r = await adminFetch<{ features: Features; kept_off: string[] }>("/admin/emergency", { method: "POST", body: { halt } });
      onSaved(r.features);
      setNote(halt ? "All trading is stopped" : r.kept_off.length ? `Resumed. Still off until the owner code: ${r.kept_off.join(", ")}` : "Trading resumed");
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`flex flex-wrap items-center gap-4 rounded-2xl border px-5 py-4 ${halted ? "border-negative/40 bg-negative/5" : "border-border bg-surface"}`}>
      <span className={`flex size-10 items-center justify-center rounded-xl ${halted ? "bg-negative/15 text-negative" : "bg-surface-3 text-text-2"}`}>
        {halted ? <AlertOctagon size={20} strokeWidth={1.75} /> : <Wrench size={20} strokeWidth={1.75} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-text">{halted ? "Trading is stopped" : "Emergency stop"}</p>
        <p className="text-xs text-text-2">{halted ? `Off: ${(live.halted ?? []).join(", ")}` : "One click turns off everything that trades or moves money. Resume brings back what was on"}</p>
        {note && <p className="mt-1 text-xs text-text">{note}</p>}
      </div>
      {halted ? (
        <button type="button" disabled={busy} onClick={() => void go(false)} className="flex h-10 items-center gap-2 rounded-lg bg-text px-4 text-sm font-medium text-bg disabled:opacity-50">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} strokeWidth={1.75} />}
          Resume trading
        </button>
      ) : (
        <button type="button" disabled={busy} onClick={() => void go(true)} className="flex h-10 items-center gap-2 rounded-lg bg-negative px-4 text-sm font-medium text-white disabled:opacity-50">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <AlertOctagon size={15} strokeWidth={1.75} />}
          Stop all trading
        </button>
      )}
    </div>
  );
}
