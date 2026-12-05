"use client";
import { ReplayPlayer } from "./trade-replay";
import type { SharedReplay } from "@/lib/replay";

/** A saved replay on its share page (no fetching: the data came with the page). */
export function SharedReplayView({ replay: r }: { replay: SharedReplay }) {
  return <ReplayPlayer spec={{ mint: r.data.mint, symbol: r.data.symbol, who: r.who, marks: r.marks, data: r.data, end: r.created }} />;
}
