"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { shieldQuote, type ShieldQuote } from "@/lib/shield";

const usd = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Kixo Shield on a demo buy: the cover's price for this amount, or why this coin has none.
 *  Coins with no fresh Kixo AI read show nothing; a coin the AI refuses says so. */
export function ShieldOption({ mint, amount, on, onChange }: { mint: string; amount: number; on: boolean; onChange: (v: boolean) => void }) {
  const [q, setQ] = useState<ShieldQuote | null>(null);
  const [left, setLeft] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      shieldQuote(mint, amount)
        .then((r) => {
          if (!alive) return;
          setQ(r);
          setLeft(r.available ? r.offer_ends_in : null);
          if (!r.available) onChange(false);
        })
        .catch(() => alive && setQ(null));
    const first = setTimeout(load, 300);
    const t = setInterval(load, 10_000);
    return () => {
      alive = false;
      clearTimeout(first);
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onChange is a state setter
  }, [mint, amount]);

  // The offer's countdown between quotes.
  useEffect(() => {
    if (left == null) return;
    const t = setInterval(() => setLeft((s) => (s == null ? s : Math.max(0, s - 1))), 1000);
    return () => clearInterval(t);
  }, [left == null]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!q) return null;
  if (!q.available) {
    // Only the AI's own refusals are worth a line; no read or an old read says nothing.
    const refused = /too likely to crash|paused/i.test(q.why);
    if (!refused) return null;
    return (
      <div className="mt-2 flex items-start gap-2 rounded-lg border border-border px-2.5 py-2 text-[11px] leading-4 text-text-2">
        <ShieldOff size={14} strokeWidth={1.5} className="mt-px shrink-0 text-warning" />
        <span>
          No Kixo Shield on this coin. {q.why}.{" "}
          <Link href="/shield" className="text-muted underline-offset-2 hover:text-text hover:underline">
            Why
          </Link>
        </span>
      </div>
    );
  }
  const expired = left != null && left <= 0;
  return (
    <label className={`mt-2 flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 text-[11px] leading-4 transition-colors ${on ? "border-emerald/40 bg-emerald/5" : "border-border hover:bg-surface-2"} ${expired ? "pointer-events-none opacity-50" : ""}`}>
      <input type="checkbox" checked={on && !expired} disabled={expired} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 accent-[#2ee59d]" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-1.5 text-text">
          <ShieldCheck size={14} strokeWidth={1.5} className={on ? "text-emerald" : "text-text-2"} />
          Kixo Shield
          <span className="ml-auto font-mono tabular-nums text-text-2">{q.premium_usd != null ? `+${usd(q.premium_usd)}` : `${(q.premium_rate * 100).toFixed(2)}%`}</span>
        </span>
        <span className="text-muted">
          {q.payout_usd != null ? `${usd(q.payout_usd)}` : `${Math.round(q.payout_rate * 100)}%`} back if it falls {Math.round((1 - q.trigger) * 100)}% within {q.cover_minutes === 60 ? "the hour" : `${q.cover_minutes} min`}
          {left != null && <> · offer ends in <span className="font-mono tabular-nums">{expired ? "0:00" : clock(left)}</span></>}
          {" · "}
          <Link href="/shield" className="underline-offset-2 hover:text-text hover:underline">
            How it works
          </Link>
        </span>
      </span>
    </label>
  );
}
