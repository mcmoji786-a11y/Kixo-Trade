"use client";
/* Picking a drawn picture: faces and patterns made from random seeds, a Shuffle for new
   ones, and "From your name" (the default art). The choice is saved as "gen:f:<seed>" or
   "gen:p:<seed>" in place of an uploaded picture. */
import { useState } from "react";
import { Shuffle } from "lucide-react";
import { GenCharacter, GenPicture, newSeed } from "./gen-art";

const batch = () => [...Array.from({ length: 7 }, () => `gen:c:${newSeed()}`), ...Array.from({ length: 3 }, () => `gen:f:${newSeed()}`), ...Array.from({ length: 2 }, () => `gen:p:${newSeed()}`)];

export function AvatarPicker({ handle, value, onChange }: { handle: string; value: string; onChange: (v: string) => void }) {
  const [options, setOptions] = useState<string[]>(() => batch());
  const chosen = (v: string) => value === v;
  const cell = (on: boolean) => `relative size-12 shrink-0 overflow-hidden rounded-full transition-transform duration-150 hover:scale-105 ${on ? "ring-2 ring-emerald ring-offset-2 ring-offset-surface" : "ring-1 ring-border"}`;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="text-xs text-text-2">Pick a picture</span>
        <button type="button" onClick={() => setOptions(batch())} className="flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs text-text-2 transition-colors hover:bg-surface-2 hover:text-text">
          <Shuffle size={13} strokeWidth={1.75} />
          Shuffle
        </button>
      </div>
      <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label="Pictures">
        <button type="button" role="radio" aria-checked={value === ""} title="Drawn from your name" onClick={() => onChange("")} className={cell(value === "")}>
          <GenCharacter seed={handle || "kixo"} />
        </button>
        {(value.startsWith("gen:") && !options.includes(value) ? [value, ...options.slice(1)] : options).map((v) => (
          <button key={v} type="button" role="radio" aria-checked={chosen(v)} onClick={() => onChange(v)} className={cell(chosen(v))}>
            <GenPicture value={v} />
          </button>
        ))}
      </div>
    </div>
  );
}
