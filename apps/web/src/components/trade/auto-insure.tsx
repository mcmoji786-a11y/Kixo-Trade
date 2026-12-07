"use client";

import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { updateSettings, useSettings } from "@/lib/settings";

/** Auto-insure on the Instant tab: the same switch as Settings, Safety. On, every demo buy
 *  is insured by Kixo when Kixo AI offers it; coins it refuses are bought without. */
export function AutoInsure() {
  const { settings } = useSettings();
  const on = settings.safety.auto_insure;
  const toggle = () => updateSettings((cur) => ({ ...cur, safety: { ...cur.safety, auto_insure: !cur.safety.auto_insure } }));
  return (
    <div className={`mt-2.5 flex items-center gap-2 rounded-lg border px-2.5 py-2 text-[11px] leading-4 transition-colors ${on ? "border-emerald/40 bg-emerald/5" : "border-border"}`}>
      <ShieldCheck size={14} strokeWidth={1.5} className={on ? "text-emerald" : "text-text-2"} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="text-text">Auto-insure</span>
        <span className="text-muted"> · {on ? "every buy Kixo AI rates calm is insured" : "insure every buy Kixo AI rates calm"} · </span>
        <Link href="/insurance" className="text-muted underline-offset-2 hover:text-text hover:underline">
          How
        </Link>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Auto-insure every buy"
        onClick={toggle}
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-emerald ${on ? "bg-emerald" : "bg-surface-3"}`}
      >
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-text transition-transform ${on ? "translate-x-4" : "translate-x-0.5"}`} />
      </button>
    </div>
  );
}
