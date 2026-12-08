"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { shieldQuote, type ShieldQuote } from "@/lib/shield";
import { updateSettings, useSettings } from "@/lib/settings";
import { Switch } from "@/components/ui/switch";

const usd = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Why a coin has no insurance right now, in a few plain words. */
function reason(why: string): { text: string; refused: boolean } {
  if (/too likely to crash/i.test(why)) return { text: "Kixo AI expects this coin to crash", refused: true };
  if (/paused/i.test(why)) return { text: "Paused: coins are crashing more than Kixo AI expected", refused: true };
  if (/first \d+ minutes/i.test(why)) return { text: "Sold in the 3 minutes after Kixo AI reads a new coin", refused: false };
  if (/moved too far/i.test(why)) return { text: "The price moved too far since Kixo AI's read", refused: false };
  if (/has none|no insurance price/i.test(why)) return { text: "Kixo AI has not read this coin", refused: false };
  if (/being set up|is off/i.test(why)) return { text: "Opening soon", refused: false };
  return { text: why, refused: false };
}

/** Kixo Insurance on a demo buy, always shown: on a coin Kixo AI just read and rates calm,
 *  the box to insure this buy with its price; otherwise why there is none. Auto-insure sits
 *  beside it either way. */
export function ShieldOption({ mint, amount, on, onChange }: { mint: string; amount: number; on: boolean; onChange: (v: boolean) => void }) {
  const { settings } = useSettings();
  const auto = settings.safety.auto_insure;
  const setAuto = (v: boolean) => updateSettings((cur) => ({ ...cur, safety: { ...cur.safety, auto_insure: v } }));
  const [q, setQ] = useState<ShieldQuote | null>(null);
  const [left, setLeft] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      shieldQuote(mint, amount >= 1 ? amount : undefined)
        .then((r) => {
          if (!alive) return;
          setQ(r);
          setLeft(r.available ? r.offer_ends_in : null);
        })
        .catch(() => alive && setQ(null));
    const first = setTimeout(load, 300);
    const t = setInterval(load, 10_000);
    return () => {
      alive = false;
      clearTimeout(first);
      clearInterval(t);
    };
  }, [mint, amount]);

  // The offer's countdown between quotes.
  useEffect(() => {
    if (left == null) return;
    const t = setInterval(() => setLeft((s) => (s == null ? s : Math.max(0, s - 1))), 1000);
    return () => clearInterval(t);
  }, [left == null]); // eslint-disable-line react-hooks/exhaustive-deps

  const autoRow = (
    <span className="flex items-center justify-between gap-2 border-t border-border/70 pt-2 text-[11px] text-muted">
      <span>
        Auto-insure every buy ·{" "}
        <Link href="/insurance" className="underline-offset-2 hover:text-text hover:underline">
          How it works
        </Link>
      </span>
      <Switch on={auto} onChange={setAuto} label="Auto-insure every buy" />
    </span>
  );

  if (!q) return null;
  if (!q.available) {
    const r = reason(q.why);
    return (
      <div className="mt-2 flex flex-col gap-2 rounded-lg border border-border px-2.5 py-2 text-[11px] leading-4">
        <span className="flex items-start gap-2">
          <ShieldOff size={14} strokeWidth={1.5} className={`mt-px shrink-0 ${r.refused ? "text-warning" : "text-muted"}`} aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="text-text">Kixo Insurance</span>
            <span className={r.refused ? "text-warning" : "text-muted"}> · not on this coin: {r.text}</span>
          </span>
        </span>
        {autoRow}
      </div>
    );
  }
  const expired = left != null && left <= 0;
  return (
    <div className={`mt-2 flex flex-col gap-2 rounded-lg border px-2.5 py-2 text-[11px] leading-4 transition-colors ${on && !expired ? "border-emerald/40 bg-emerald/5" : "border-border"}`}>
      <label className={`flex cursor-pointer items-start gap-2 ${expired ? "pointer-events-none opacity-50" : ""}`}>
        <input type="checkbox" checked={on && !expired} disabled={expired} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 accent-[#2ee59d]" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-1.5 text-text">
            <ShieldCheck size={14} strokeWidth={1.5} className={on ? "text-emerald" : "text-text-2"} aria-hidden="true" />
            Insure this buy
            <span className="ml-auto font-mono tabular-nums text-text-2">{q.premium_usd != null ? `+${usd(q.premium_usd)}` : `${(q.premium_rate * 100).toFixed(2)}%`}</span>
          </span>
          <span className="text-muted">
            {q.payout_usd != null ? usd(q.payout_usd) : `${Math.round(q.payout_rate * 100)}%`} back if it falls {Math.round((1 - q.trigger) * 100)}% within the hour
            {left != null && (
              <>
                {" "}
                · offer ends in <span className="font-mono tabular-nums">{expired ? "0:00" : clock(left)}</span>
              </>
            )}
          </span>
          {amount > q.max_cover_usd && (
            <span className="text-warning">
              Only <span className="font-mono tabular-nums">{usd(q.max_cover_usd)}</span> of your <span className="font-mono tabular-nums">{usd(amount)}</span> is insured, the rest is not
            </span>
          )}
        </span>
      </label>
      {autoRow}
    </div>
  );
}
