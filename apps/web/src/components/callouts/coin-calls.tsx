"use client";
/* The trade page's callouts: "Call" to call this coin at its live market cap (with a note
   and, if wanted, a plan), and "N calls" listing who called it in the last 7 days with
   how each call is doing and each caller's record. */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2, Megaphone } from "lucide-react";
import { useFeatures } from "@/lib/features";
import { useAccount, openLogin } from "@/lib/account";
import { usd } from "@/lib/gateway";
import { pushToast } from "@/lib/toast";
import { useAiRisk } from "@/lib/ai-risk";
import { getMine, makeCall, mins, useCoinCalls, type Eligibility } from "@/lib/callouts";
import { CallCard } from "./call-card";

/** Closes a popover on a click outside or Escape. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open, close]);
  return ref;
}

/** "N calls" on the coin: opens the list. Nothing when nobody called it. */
export function CoinCallsBadge({ mint }: { mint: string }) {
  const on = useFeatures().callouts;
  const calls = useCoinCalls(mint, on);
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  if (!on || calls.length === 0) return null;
  const best = Math.max(...calls.map((c) => c.peak_x ?? 1));
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title={`Called by ${calls.length} Kixo trader${calls.length === 1 ? "" : "s"} in the last 7 days`}
        className="flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-sm text-text-2 transition-colors hover:bg-surface-2 hover:text-text"
      >
        <Megaphone size={14} strokeWidth={1.5} />
        <span className="font-mono text-xs text-text">{calls.length}</span>
        <span className="tool-label">call{calls.length === 1 ? "" : "s"}</span>
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-[min(26rem,calc(100vw-2rem))] rounded-lg border border-border bg-surface-2 shadow-lg">
          <div className="flex items-baseline justify-between border-b border-border px-4 py-2.5">
            <p className="text-sm font-medium text-text">Calls on this coin</p>
            <p className="text-xs text-muted">7 days · best since a call {best.toFixed(best >= 10 ? 0 : 2)}x</p>
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            {calls.map((c) => (
              <CallCard key={c.id} c={c} showCoin={false} />
            ))}
          </div>
          <Link href="/callouts" className="block border-t border-border px-4 py-2 text-center text-xs text-text-2 hover:text-text">
            All calls and the leaderboard
          </Link>
        </div>
      )}
    </div>
  );
}

/** "Call": call this coin. */
export function CallButton({ mint, symbol, mcUsd }: { mint: string; symbol: string; mcUsd: number | null }) {
  const on = useFeatures().callouts;
  const auth = useAccount();
  // Opened from Callouts' "Call a coin" (?call=1): the form starts open once signed in.
  const wanted = useSearchParams().get("call") === "1";
  const [choice, setOpen] = useState<boolean | null>(null);
  const open = choice ?? (wanted && auth.status === "signed-in");
  const ref = useDismiss(open, () => setOpen(false));
  if (!on) return null;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => (auth.status === "signed-in" ? setOpen(!open) : openLogin(`/token/${mint}`))}
        aria-expanded={open}
        title="Call this coin to your followers"
        aria-label="Call this coin"
        className="flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-sm text-text-2 transition-colors hover:bg-surface-2 hover:text-text"
      >
        <Megaphone size={14} strokeWidth={1.5} />
        <span className="tool-label">Call</span>
      </button>
      {open && <CallForm mint={mint} symbol={symbol} mcUsd={mcUsd} done={() => setOpen(false)} />}
    </div>
  );
}

function CallForm({ mint, symbol, mcUsd, done }: { mint: string; symbol: string; mcUsd: number | null; done: () => void }) {
  const [elig, setElig] = useState<Eligibility | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [target, setTarget] = useState("");
  const [stop, setStop] = useState("");
  const [busy, setBusy] = useState(false);
  const risk = useAiRisk(mint, useFeatures().ai_risk)?.dump ?? null;

  useEffect(() => {
    getMine()
      .then((m) => setElig(m.eligibility ?? null))
      .catch((e) => setErr(e instanceof Error ? e.message : "Could not load"));
  }, []);

  const t = target.trim() ? Number(target) : undefined;
  const s = stop.trim() ? Number(stop) : undefined;
  const planBad = (t != null && !(t >= 1.1 && t <= 1000)) || (s != null && !(s >= 5 && s <= 95));

  const submit = async () => {
    setBusy(true);
    try {
      const c = await makeCall({ mint, note: note.trim(), target_x: t, stop_pct: s });
      pushToast({ tone: "good", title: `You called ${c.symbol || symbol}`, body: `At ${usd(c.entry_mc)} market cap. Your followers were told, and Kixo scores it for 7 days` });
      window.dispatchEvent(new Event("kixo:callout"));
      done();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The call was not made");
    } finally {
      setBusy(false);
    }
  };


  return (
    <div className="absolute right-0 z-30 mt-2 w-[min(22rem,calc(100vw-2rem))] rounded-lg border border-border bg-surface-2 p-3 shadow-lg">
      <p className="text-sm font-medium text-text">Call {symbol}</p>
      <p className="mt-0.5 text-xs text-muted">
        At the live market cap, now {usd(mcUsd)}. Your followers hear at once, and Kixo scores the call from the market for 7 days. A call cannot be deleted
      </p>

      {!elig && !err && (
        <p className="mt-3 flex items-center gap-2 text-xs text-muted">
          <Loader2 size={12} className="animate-spin" /> Checking
        </p>
      )}

      {elig && !elig.can_call && (
        <div className="mt-3 rounded-md border border-border p-2.5 text-xs text-text-2">
          <p>{elig.next_at ? `One call every ${elig.cooldown_hours} hours. Your next call opens in ${mins(elig.wait_mins ?? 0)}` : elig.reason}</p>
          {!elig.handle && (
            <Link href="/community" className="mt-1 inline-block text-text hover:text-emerald">
              Make your profile
            </Link>
          )}
          {elig.handle && elig.trades < elig.min_trades && <p className="mt-1 text-muted">{elig.trades} of {elig.min_trades} trades so far</p>}
        </div>
      )}

      {elig?.can_call && (
        <form
          className="mt-3 flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy && !planBad) submit();
          }}
        >
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted">Why (optional)</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, 280))}
              rows={3}
              placeholder="Dev still holds, strong buyers, early"
              className="resize-none rounded-md border border-border bg-surface px-2 py-1.5 text-sm text-text outline-none placeholder:text-muted focus:border-emerald/50"
            />
            <span className="self-end font-mono text-[11px] text-muted">{note.length}/280</span>
          </label>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <PlanInput label="Take profit at" unit="x" value={target} onChange={setTarget} placeholder="3" />
            <PlanInput label="Stop after a fall of" unit="%" value={stop} onChange={setStop} placeholder="40" />
          </div>
          <p className="text-[11px] text-muted">A plan is optional. When given, Kixo shows whether the target or the stop came first</p>
          {planBad && <p className="text-xs text-negative">Take profit 1.1x to 1000x, stop 5% to 95%</p>}
          {risk != null && risk >= 0.4 && (
            <p className="text-xs text-warning">Kixo AI gives this coin a {Math.round(risk * 100)}% chance of falling to 30% within the hour. That shows on your call</p>
          )}
          <button type="submit" disabled={busy || planBad} className="mt-1 flex h-9 items-center justify-center gap-2 rounded-lg bg-text text-sm font-medium text-bg hover:opacity-90 disabled:opacity-50">
            {busy && <Loader2 size={14} className="animate-spin" />}
            Call {symbol}
          </button>
        </form>
      )}

      {err && <p className="mt-2 text-xs text-negative">{err}</p>}
    </div>
  );
}

function PlanInput({ label, unit, value, onChange, placeholder }: { label: string; unit: string; value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-muted">{label}</span>
      <span className="flex h-8 items-center gap-1 rounded-md border border-border bg-surface px-2 focus-within:border-emerald/50">
        <input value={value} onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ""))} inputMode="decimal" placeholder={placeholder} className="min-w-0 flex-1 bg-transparent font-mono text-sm text-text outline-none placeholder:text-muted" />
        <span className="font-mono text-muted">{unit}</span>
      </span>
    </label>
  );
}
