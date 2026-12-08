"use client";

/** An on/off switch (was the Sniper menu's; Wallet Monitor and others use it). */
export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-emerald ${on ? "border-emerald/50 bg-emerald/80" : "border-border bg-surface-3"}`}
    >
      <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-text transition-[left] ${on ? "left-[18px]" : "left-0.5"}`} />
    </button>
  );
}
