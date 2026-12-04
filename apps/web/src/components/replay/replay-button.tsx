"use client";
import { Play } from "lucide-react";
import { useFeatures } from "@/lib/features";

/** The small Replay button on a trade row; hidden while replays are switched off. */
export function ReplayButton({ onClick }: { onClick: () => void }) {
  if (!useFeatures().replay) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      title="Replay this trade"
      aria-label="Replay this trade"
      className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border text-text-2 transition-colors hover:bg-surface-3 hover:text-text"
    >
      <Play size={14} strokeWidth={1.5} />
    </button>
  );
}
