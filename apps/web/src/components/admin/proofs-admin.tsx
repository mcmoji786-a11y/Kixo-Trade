"use client";
/* AI proof posts: coins Kixo AI called Danger that then fell 70%+ within the hour (gateway
   /ai/proofs, last 48 hours), deepest fall first. Opening one plays its coin replay with the
   AI call 9:16 video and picture ready to download. The totals show the whole record, so a
   post never claims more than it shows. */
import { useEffect, useState } from "react";
import { Loader2, RotateCw } from "lucide-react";
import { GATEWAY_HTTP } from "@/lib/gateway";
import { ReplayPlayer } from "@/components/replay/trade-replay";

type Proof = { mint: string; symbol: string; kind: "score" | "early"; at: number; dump: number; low_x: number; high_x: number };
type Reply = { on: boolean; window_h?: number; danger_calls?: number; danger_crashed?: number; items?: Proof[] };

export function ProofsAdmin() {
  const [data, setData] = useState<Reply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Proof | null>(null);
  const [n, setN] = useState(0);

  useEffect(() => {
    let live = true;
    fetch(`${GATEWAY_HTTP}/ai/proofs`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`The gateway answered ${r.status}`))))
      .then((d: Reply) => live && (setData(d), setError(null)))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [n]);

  if (error) return <p className="text-sm text-negative">{error}</p>;
  if (!data) return <p className="flex items-center gap-2 text-sm text-text-2"><Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> Loading</p>;
  if (!data.on) return <p className="text-sm text-text-2">Kixo AI is switched off</p>;
  const calls = data.danger_calls ?? 0;
  const crashed = data.danger_crashed ?? 0;
  const items = data.items ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface px-5 py-3.5 text-sm">
        <span className="text-text-2">Last {data.window_h} hours:</span>
        <span className="font-mono tabular-nums text-text">{calls.toLocaleString("en-US")}</span>
        <span className="text-text-2">Danger calls at 2 minutes,</span>
        <span className="font-mono tabular-nums text-text">{crashed.toLocaleString("en-US")}</span>
        <span className="text-text-2">fell 70%+ within the hour{calls ? ` (${Math.round((crashed / calls) * 100)}%)` : ""}</span>
        <button type="button" onClick={() => setN((x) => x + 1)} className="ml-auto flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs text-text-2 hover:bg-surface-3 hover:text-text">
          <RotateCw size={14} strokeWidth={1.5} /> Refresh
        </button>
      </div>
      <p className="text-xs text-muted">Quote the totals with any proof post. Picking only the wins and calling it the record would mislead people</p>

      {open && (
        <div>
          <ReplayPlayer key={open.mint} spec={{ mint: open.mint, symbol: open.symbol, who: "Coin replay, launch to now", marks: [] }} onClose={() => setOpen(null)} />
        </div>
      )}

      {items.length === 0 ? (
        <p className="rounded-xl border border-border bg-surface px-5 py-8 text-sm text-text-2">No Danger call has crashed in this window yet</p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
          {items.map((p) => (
            <li key={p.mint} className="flex items-center gap-4 px-5 py-2.5 text-sm">
              <span className="w-28 truncate font-medium text-text">{p.symbol || `${p.mint.slice(0, 4)}…`}</span>
              <span className="w-32 text-xs text-text-2">{p.kind === "early" ? "30-second read" : "2-minute score"}</span>
              <span className="w-28 font-mono text-xs tabular-nums text-text-2">{Math.round(p.dump * 100)}% crash chance</span>
              <span className="w-24 font-mono tabular-nums text-negative">-{Math.round((1 - p.low_x) * 100)}%</span>
              <span className="font-mono text-xs text-muted">{new Date(p.at * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
              <button type="button" onClick={() => setOpen(p)} className="ml-auto flex h-8 items-center rounded-lg border border-border px-3 text-xs text-text-2 hover:bg-surface-3 hover:text-text">
                Open replay
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
