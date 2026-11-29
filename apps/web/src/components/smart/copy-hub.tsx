"use client";
/* Copy trading on Smart Money: one place to start a copy of anyone Kixo can follow (a Smart
   Money wallet, any wallet, a KOL on X, a Kixo trader), see every copy's result with its
   open coins and rules, change or pause it, and read every trade it copied or skipped and
   why. Copies run in this browser while Kixo is open (lib/copy.ts, copy-engine.tsx). */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Copy as CopyIcon, History, Search, Users } from "lucide-react";
import { useCopies, type Copy } from "@/lib/copy";
import { useFeatures } from "@/lib/features";
import { getKols, type Kol } from "@/lib/kols";
import { getLeaders, type Leader as KixoLeader } from "@/lib/social";
import { tokenHref } from "@/lib/open-token";
import { formatAge, useNow } from "@/components/radar/use-radar-feed";
import { WalletDot } from "@/components/monitor/wallet-dot";
import { WalletLink } from "@/components/tracker/wallet-tracker";
import { TraderAvatar } from "@/components/social/social-bits";
import { CopyButton, CopyRow, type CopyLeader } from "./copy-trading";

type Source = "smart" | "wallet" | "kols" | "kixo";
const SOURCES: [Source, string][] = [
  ["smart", "Smart Money"],
  ["wallet", "Any wallet"],
  ["kols", "KOLs on X"],
  ["kixo", "Kixo traders"],
];

const money = (venue: Copy["venue"], v: number) => (venue === "demo" ? `${v < 0 ? "−" : "+"}$${Math.abs(v).toFixed(2)}` : `${v < 0 ? "−" : "+"}${Math.abs(v).toFixed(4)} SOL`);
const isAddress = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

export function CopyHub({ leaders }: { leaders: CopyLeader[] }) {
  const on = useFeatures().copy_trading;
  const copies = useCopies();
  const now = useNow();
  if (!on) return <p className="rounded-2xl border border-border bg-surface px-6 py-12 text-center text-sm text-text-2">Copy trading is paused by the Kixo team for now</p>;

  const running = copies.filter((c) => c.status === "running");
  const demo = copies.filter((c) => c.venue === "demo");
  const real = copies.filter((c) => c.venue === "real");
  const demoPnl = demo.reduce((s, c) => s + c.realized, 0);
  const realPnl = real.reduce((s, c) => s + c.realized, 0);
  const events = copies.flatMap((c) => c.events.map((e) => ({ ...e, copy: c }))).sort((a, b) => b.at - a.at);
  const day = events.filter((e) => now && now - e.at < 86_400_000);
  const done = day.filter((e) => e.result === "done").length;
  const skipped = day.filter((e) => e.result === "skipped").length;
  const sells = copies.flatMap((c) => c.events).filter((e) => e.side === "sell" && e.result === "done" && e.profit != null);
  const winRate = sells.length ? (sells.filter((e) => (e.profit ?? 0) > 0).length / sells.length) * 100 : null;
  const byWallet = new Map(leaders.map((l) => [l.wallet, l]));

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-2xl border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-x-8 gap-y-4 px-5 py-4">
          <div className="flex items-center gap-3">
            <span className={`grid size-11 place-items-center rounded-xl ${running.length ? "bg-emerald/12 text-emerald" : "bg-surface-3 text-text-2"}`}>
              <CopyIcon size={20} strokeWidth={1.75} />
            </span>
            <div>
              <p className="text-base font-medium text-text">Copy trading</p>
              <p className={`mt-0.5 flex items-center gap-1.5 text-xs ${running.length ? "text-emerald" : "text-muted"}`}>
                <span className={`size-1.5 rounded-full ${running.length ? "live-ring bg-emerald" : "bg-muted"}`} />
                {running.length ? `${running.length} running in this browser` : "Start a copy below"}
              </p>
            </div>
          </div>
          <dl className="grid w-full grid-cols-3 gap-x-4 gap-y-3 sm:flex sm:w-auto sm:flex-1 sm:flex-wrap sm:items-center sm:gap-x-8">
            <Fig label="Copies" value={`${running.length} / ${copies.length}`} sub="running / all" />
            <Fig label="Demo result" value={demo.length ? money("demo", demoPnl) : "—"} tone={demoPnl > 0 ? "text-positive" : demoPnl < 0 ? "text-negative" : "text-text"} />
            {real.length > 0 && <Fig label="Real result" value={money("real", realPnl)} tone={realPnl > 0 ? "text-positive" : realPnl < 0 ? "text-negative" : "text-text"} />}
            <Fig label="Copied, 24 h" value={String(done)} sub={`${skipped} skipped`} />
            <Fig label="Sells in profit" value={winRate != null ? `${winRate.toFixed(0)}%` : "—"} sub={`${sells.length} sells`} />
          </dl>
        </div>
        <p className="border-t border-border px-5 py-2.5 text-xs text-text-2">Copies run in this browser while Kixo is open: every buy of the person you copy is bought on your account with your rules, and sold when they sell or at your own take profit and stop loss. Every copy starts on demo.</p>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-4">
          <section className="overflow-hidden rounded-2xl border border-border bg-surface">
            <div className="flex items-center justify-between border-b border-border px-5 py-3">
              <h2 className="text-sm font-medium text-text">Your copies</h2>
              <span className="text-xs text-muted">{copies.length} of 10</span>
            </div>
            {copies.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-8 py-12 text-center">
                <CopyIcon size={20} strokeWidth={1.5} className="text-muted" />
                <p className="text-sm text-text">No copies yet</p>
                <p className="max-w-sm text-xs text-muted">Pick someone on the right: a Smart Money wallet with a good copy score, any wallet, a KOL or a Kixo trader. It starts on your demo account</p>
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {copies.map((c) => (
                  <CopyRow key={c.id} c={c} leader={byWallet.get(c.leader) ?? null} />
                ))}
              </ul>
            )}
          </section>

          <section className="overflow-hidden rounded-2xl border border-border bg-surface">
            <div className="flex items-center justify-between border-b border-border px-5 py-3">
              <h2 className="flex items-center gap-2 text-sm font-medium text-text">
                <History size={15} strokeWidth={1.75} className="text-text-2" />
                Every copied trade
              </h2>
              <span className="text-xs text-muted">copied, skipped and why</span>
            </div>
            {events.length === 0 ? (
              <p className="px-6 py-10 text-center text-xs text-muted">Each trade a copy makes or skips shows here, with the reason</p>
            ) : (
              <ul className="max-h-[440px] divide-y divide-border overflow-y-auto">
                {events.slice(0, 120).map((e, i) => (
                  <li key={`${e.copy.id}${e.at}${i}`} className="flex items-center gap-3 px-5 py-2 text-xs">
                    <span className={`w-9 shrink-0 rounded px-1 text-center font-medium ${e.side === "buy" ? "bg-positive/12 text-positive" : "bg-negative/12 text-negative"}`}>{e.side === "buy" ? "Buy" : "Sell"}</span>
                    <Link href={tokenHref(e.mint)} className="w-24 shrink-0 truncate text-text hover:text-cyan">
                      {e.symbol}
                    </Link>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${e.result === "done" ? "bg-emerald/12 text-emerald" : e.result === "skipped" ? "bg-surface-3 text-text-2" : "bg-negative/12 text-negative"}`}>{e.result === "done" ? (e.note ? e.note : "copied") : e.result}</span>
                    <span className="min-w-0 flex-1 truncate text-text-2">{e.result === "done" ? (e.profit != null ? money(e.copy.venue, e.profit) : "") : e.note}</span>
                    <span className="max-w-28 shrink-0 truncate text-muted">{e.copy.label || (e.copy.leader.startsWith("@") ? e.copy.leader : `${e.copy.leader.slice(0, 4)}…`)}</span>
                    <span className="w-10 shrink-0 text-right font-mono text-muted">{now ? formatAge((now - e.at) / 1000) : ""}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <StartCopy leaders={leaders} />
      </div>
    </div>
  );
}

function Fig({ label, value, sub, tone = "text-text" }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="min-w-24">
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className={`font-mono text-base tabular-nums whitespace-nowrap ${tone}`}>{value}</dd>
      {sub && <p className="text-[10px] text-muted">{sub}</p>}
    </div>
  );
}

/** Who to copy: four places to pick from, each with its own Copy button and settings. */
function StartCopy({ leaders }: { leaders: CopyLeader[] }) {
  const [src, setSrc] = useState<Source>("smart");
  return (
    <aside className="flex flex-col self-start overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="border-b border-border px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-medium text-text">
          <Users size={15} strokeWidth={1.75} className="text-text-2" />
          Start a copy
        </h2>
        <div className="mt-3 grid grid-cols-4 rounded-lg border border-border p-0.5" role="group" aria-label="Copy from">
          {SOURCES.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={src === k} onClick={() => setSrc(k)} className={`h-7 rounded-md text-[11px] transition-colors ${src === k ? "bg-surface-3 text-text" : "text-muted hover:text-text"}`}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {src === "smart" && <FromSmart leaders={leaders} />}
      {src === "wallet" && <FromWallet />}
      {src === "kols" && <FromKols />}
      {src === "kixo" && <FromKixo />}
    </aside>
  );
}

function FromSmart({ leaders }: { leaders: CopyLeader[] }) {
  // Best to copy first: a measured copy score, highest first; then by profit.
  const list = [...leaders].sort((a, b) => (b.copy_return_pct ?? -Infinity) - (a.copy_return_pct ?? -Infinity) || b.realized_sol - a.realized_sol).slice(0, 12);
  if (!list.length) return <p className="px-4 py-8 text-center text-xs text-muted">No Smart Money wallets listed right now</p>;
  return (
    <ul className="max-h-[520px] divide-y divide-border overflow-y-auto">
      {list.map((l, i) => (
        <li key={l.wallet} className="flex items-center gap-3 px-4 py-2.5">
          <WalletDot address={l.wallet} size={24} />
          <span className="min-w-0 flex-1">
            <WalletLink address={l.wallet} badges={false} />
            <span className="block font-mono text-[11px] text-muted">
              {l.copy_return_pct == null ? (
                "copy score measuring"
              ) : (
                <span className={l.copy_return_pct >= 0 ? "text-positive" : "text-negative"}>
                  copy {l.copy_return_pct >= 0 ? "+" : "−"}
                  {Math.abs(l.copy_return_pct).toFixed(1)}%
                </span>
              )}{" "}
              · {l.win_rate.toFixed(0)}% won · +{l.realized_sol.toFixed(1)} SOL
            </span>
          </span>
          <CopyButton leader={l} label={`Smart #${i + 1}`} />
        </li>
      ))}
    </ul>
  );
}

function FromWallet() {
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const a = address.trim();
  const ok = isAddress(a);
  return (
    <div className="flex flex-col gap-2 p-4">
      <p className="text-xs text-text-2">Paste any Solana wallet. Its buys and sells on coins Kixo tracks are copied with your rules</p>
      <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Wallet address" aria-label="Wallet address" spellCheck={false} className="h-9 rounded-lg border border-border bg-bg px-3 font-mono text-sm text-text outline-none placeholder:font-sans placeholder:text-muted focus:border-emerald/50" />
      <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name (optional)" aria-label="Name" className="h-9 rounded-lg border border-border bg-bg px-3 text-sm text-text outline-none placeholder:text-muted focus:border-emerald/50" />
      {a && !ok && <p className="text-[11px] text-negative">That is not a Solana wallet address</p>}
      {ok && (
        <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
          <WalletLink address={a} badges={false} />
          <CopyButton leader={{ wallet: a, coins: 0, win_rate: 0, realized_sol: 0, copy_coins: 0, copy_return_pct: null }} label={label.trim() || undefined} />
        </div>
      )}
    </div>
  );
}

function FromKols() {
  const [kols, setKols] = useState<Kol[] | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    let alive = true;
    getKols()
      .then((k) => alive && setKols(k))
      .catch(() => alive && setKols([]));
    return () => {
      alive = false;
    };
  }, []);
  const list = useMemo(() => (kols ?? []).filter((k) => !q || `${k.name} ${k.x}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => (b.last_trade ?? 0) - (a.last_trade ?? 0)), [kols, q]);
  return (
    <>
      <label className="flex h-10 items-center gap-2 border-b border-border px-4">
        <Search size={13} strokeWidth={1.75} className="text-muted" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search KOLs" aria-label="Search KOLs" className="min-w-0 flex-1 bg-transparent text-xs text-text outline-none placeholder:text-muted" />
      </label>
      {!kols ? (
        <p className="px-4 py-8 text-center text-xs text-muted">Loading</p>
      ) : !list.length ? (
        <p className="px-4 py-8 text-center text-xs text-muted">No KOLs listed yet</p>
      ) : (
        <ul className="max-h-[480px] divide-y divide-border overflow-y-auto">
          {list.map((k) => (
            <li key={k.address} className="flex items-center gap-3 px-4 py-2.5">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-surface-3 text-xs text-text-2">{k.name.slice(0, 1).toUpperCase()}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-text">{k.name}</span>
                <span className="block font-mono text-[11px] text-muted">
                  {k.buys_24h} buys · {k.sells_24h} sells today
                </span>
              </span>
              <CopyButton leader={{ wallet: k.address, coins: 0, win_rate: 0, realized_sol: 0, copy_coins: 0, copy_return_pct: null }} label={k.name} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function FromKixo() {
  const [rows, setRows] = useState<KixoLeader[] | null>(null);
  useEffect(() => {
    let alive = true;
    getLeaders("7d")
      .then(async (r) => (r.leaders.length ? r : getLeaders("all")))
      .then((r) => alive && setRows(r.leaders))
      .catch(() => alive && setRows([]));
    return () => {
      alive = false;
    };
  }, []);
  if (!rows) return <p className="px-4 py-8 text-center text-xs text-muted">Loading</p>;
  if (!rows.length) return <p className="px-4 py-8 text-center text-xs text-muted">No Kixo traders ranked yet</p>;
  return (
    <ul className="max-h-[520px] divide-y divide-border overflow-y-auto">
      {rows.map((l) => (
        <li key={l.handle} className="flex items-center gap-3 px-4 py-2.5">
          <Link href={`/u/${l.handle}`} className="flex min-w-0 flex-1 items-center gap-3">
            <TraderAvatar handle={l.handle} src={l.avatar_url} size={28} />
            <span className="min-w-0">
              <span className="block truncate text-sm text-text">{l.display_name || l.handle}</span>
              <span className="block font-mono text-[11px] text-muted">
                <span className={(l.realized_usd ?? 0) >= 0 ? "text-positive" : "text-negative"}>{l.realized_usd == null ? "hidden" : `${l.realized_usd >= 0 ? "+" : "−"}$${Math.abs(l.realized_usd).toFixed(0)}`}</span> · {Math.round(l.win_rate)}% won
              </span>
            </span>
          </Link>
          <CopyButton leader={{ wallet: `@${l.handle}`, coins: 0, win_rate: 0, realized_sol: 0, copy_coins: 0, copy_return_pct: null }} label={l.display_name || `@${l.handle}`} />
        </li>
      ))}
    </ul>
  );
}
