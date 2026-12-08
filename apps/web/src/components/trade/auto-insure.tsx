"use client";

import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { updateSettings, useSettings } from "@/lib/settings";
import { Switch } from "@/components/ui/switch";

/** Auto-insure on the Instant tab: the same switch as Settings, Safety. On, every demo buy
 *  is insured by Kixo when Kixo AI offers it; coins it refuses are bought without. */
export function AutoInsure() {
  const { settings } = useSettings();
  const on = settings.safety.auto_insure;
  const set = (v: boolean) => updateSettings((cur) => ({ ...cur, safety: { ...cur.safety, auto_insure: v } }));
  return (
    <div className={`mt-2.5 flex items-center gap-3 rounded-lg border px-3 py-2 transition-colors ${on ? "border-emerald/40 bg-emerald/5" : "border-border"}`}>
      <ShieldCheck size={16} strokeWidth={1.5} className={`shrink-0 ${on ? "text-emerald" : "text-text-2"}`} aria-hidden="true" />
      <span className="min-w-0 flex-1 text-[11px] leading-4">
        <span className="block text-xs text-text">Auto-insure</span>
        <span className="text-muted">
          {on ? "Every buy Kixo AI rates calm is insured" : "Insure every buy Kixo AI rates calm"} ·{" "}
          <Link href="/insurance" className="underline-offset-2 hover:text-text hover:underline">
            How
          </Link>
        </span>
      </span>
      <Switch on={on} onChange={set} label="Auto-insure every buy" />
    </div>
  );
}
