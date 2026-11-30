/** Loading placeholders shaped like the content they stand in for (see `.skel` in
 *  globals.css). Fixed shapes, no random values, so server and browser render the same. */

// Candle bodies for the chart placeholder: [bottom %, height %], a gentle climb.
const CANDLES: [number, number][] = [
  [30, 10], [33, 8], [28, 12], [34, 9], [38, 11], [36, 7], [40, 12], [44, 9], [41, 10], [47, 13],
  [52, 8], [49, 11], [55, 10], [58, 12], [54, 9], [60, 11], [63, 8], [59, 12], [65, 10], [68, 9],
  [64, 11], [70, 12], [73, 8], [69, 10],
];

export function ChartSkeleton({ label }: { label?: string }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex flex-col" aria-hidden={!label} role={label ? "status" : undefined}>
      <div className="relative flex-1 px-6 pt-8 pb-10">
        <div className="relative flex h-full items-stretch justify-between gap-1.5">
          {CANDLES.map(([bottom, height], i) => (
            <span key={i} className="relative h-full w-full max-w-3">
              <span className="skel absolute left-1/2 w-px -translate-x-1/2 opacity-60" style={{ bottom: `${bottom - 4}%`, height: `${height + 8}%` }} />
              <span className="skel absolute inset-x-0 rounded-[2px]" style={{ bottom: `${bottom}%`, height: `${height}%` }} />
            </span>
          ))}
        </div>
        {label && <p className="absolute inset-x-0 bottom-3 text-center text-xs text-muted">{label}</p>}
      </div>
    </div>
  );
}

/** List rows: `cols` text-like bars per row. */
export function RowsSkeleton({ rows = 8, cols = 4, height = "h-6", label }: { rows?: number; cols?: number; height?: string; label?: string }) {
  const widths = ["w-14", "w-16", "w-20", "w-10", "w-12", "w-24"];
  return (
    <div role="status" aria-label={label ?? "Loading"} className="flex flex-col">
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className={`grid ${height} items-center gap-2 px-3`} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {Array.from({ length: cols }, (_, c) => (
            <span key={c} className={`skel h-2.5 rounded ${widths[(r + c * 2) % widths.length]} ${c === cols - 1 ? "justify-self-end" : ""}`} />
          ))}
        </div>
      ))}
      {label && <p className="px-3 pt-3 text-center text-xs text-muted">{label}</p>}
    </div>
  );
}
