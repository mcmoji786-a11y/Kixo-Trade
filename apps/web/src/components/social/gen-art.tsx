/* Every trader's own picture and banner, drawn from their handle: a small grid of tiles,
   each a block of colour with a quarter circle, half circle, circle or triangle on it, in
   one family of Kixo greens and cyans picked by the handle. The same handle always gives
   the same art, so a profile looks like itself everywhere without an upload. */

type Rand = () => number;

/** A seeded random stream from a string (FNV-1a into mulberry32). */
function seeded(text: string): Rand {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Five colours around one hue from green to sky blue (never purple): deep, dark, mid,
 *  bright, pale. Each handle also gets its own brightness and saturation, so pictures
 *  side by side in a list tell apart at a glance. */
function palette(r: Rand): string[] {
  const hue = 140 + Math.floor(r() * 66);
  const near = hue + (r() < 0.5 ? -18 : 18);
  const sat = 45 + Math.floor(r() * 35);
  const lift = Math.floor(r() * 10);
  return [`hsl(${hue} 30% ${8 + lift}%)`, `hsl(${near} ${sat - 10}% ${18 + lift}%)`, `hsl(${hue} ${sat}% ${34 + lift}%)`, `hsl(${near} ${sat + 10}% ${48 + lift}%)`, `hsl(${hue} 55% ${74 + lift}%)`];
}

function tile(r: Rand, colors: string[], x: number, y: number, s: number, key: string) {
  const pick = () => colors[Math.floor(r() * colors.length)];
  const bg = pick();
  let fg = pick();
  if (fg === bg) fg = colors[(colors.indexOf(bg) + 2) % colors.length];
  const kind = Math.floor(r() * 6);
  const turn = Math.floor(r() * 4) * 90;
  const c = `${x + s / 2} ${y + s / 2}`;
  const shape =
    kind === 0 ? (
      // Quarter circle from a corner.
      <path d={`M${x} ${y}h${s}a${s} ${s} 0 0 1 -${s} ${s}z`} fill={fg} transform={`rotate(${turn} ${c})`} />
    ) : kind === 1 ? (
      // Half circle on an edge.
      <path d={`M${x} ${y + s / 2}a${s / 2} ${s / 2} 0 0 1 ${s} 0z`} fill={fg} transform={`rotate(${turn} ${c})`} />
    ) : kind === 2 ? (
      <circle cx={x + s / 2} cy={y + s / 2} r={s * 0.32} fill={fg} />
    ) : kind === 3 ? (
      <path d={`M${x} ${y}h${s}L${x} ${y + s}z`} fill={fg} transform={`rotate(${turn} ${c})`} />
    ) : kind === 4 ? (
      <rect x={x + s * 0.25} y={y + s * 0.25} width={s * 0.5} height={s * 0.5} fill={fg} />
    ) : null;
  return (
    <g key={key}>
      <rect x={x} y={y} width={s} height={s} fill={bg} />
      {shape}
    </g>
  );
}

function grid(seed: string, cols: number, rows: number, s: number) {
  const r = seeded(seed);
  const colors = palette(r);
  const out = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) out.push(tile(r, colors, i * s, j * s, s, `${i}-${j}`));
  return out;
}

/** The handle's picture, a 3 by 3 grid, filling its box (the box clips it round). */
export function GenAvatar({ seed }: { seed: string }) {
  return (
    <svg viewBox="0 0 90 90" className="absolute inset-0 h-full w-full" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
      {grid(`a:${seed}`, 3, 3, 30)}
    </svg>
  );
}

/** The handle's banner: the same family of tiles, wide, a little dimmed so text and the
 *  picture read on it. */
export function GenBanner({ seed, className = "" }: { seed: string; className?: string }) {
  return (
    <svg viewBox="0 0 480 160" className={`h-full w-full ${className}`} aria-hidden="true" preserveAspectRatio="xMidYMid slice">
      {grid(`a:${seed}`, 12, 4, 40)}
      <rect width="480" height="160" fill="black" opacity="0.45" />
    </svg>
  );
}

/** A face, drawn from a seed: a soft square head turned a little, two eyes and a mouth
 *  (smile, flat or open), in the same family of colours as the patterns. */
export function GenFace({ seed }: { seed: string }) {
  const r = seeded(`f:${seed}`);
  const c = palette(r);
  const bg = c[1 + Math.floor(r() * 2)];
  const head = c[3 + Math.floor(r() * 2)];
  const ink = c[0];
  const turn = Math.round(r() * 40 - 20);
  const shiftX = Math.round(r() * 12 - 6);
  const shiftY = Math.round(r() * 10 - 4);
  const round = 10 + Math.floor(r() * 26);
  const eyeGap = 9 + Math.floor(r() * 5);
  const eyeY = 40 + Math.floor(r() * 6);
  const mouth = Math.floor(r() * 3);
  const eyes = Math.floor(r() * 2);
  const cx = 45 + shiftX / 2;
  return (
    <svg viewBox="0 0 90 90" className="absolute inset-0 h-full w-full" aria-hidden="true">
      <rect width="90" height="90" fill={bg} />
      <rect x={18 + shiftX} y={18 + shiftY} width="56" height="62" rx={round} fill={head} transform={`rotate(${turn} 45 50)`} />
      <g transform={`rotate(${Math.round(turn / 2)} 45 50)`}>
        {eyes === 0 ? (
          <>
            <circle cx={cx - eyeGap} cy={eyeY} r="3.6" fill={ink} />
            <circle cx={cx + eyeGap} cy={eyeY} r="3.6" fill={ink} />
          </>
        ) : (
          <>
            <rect x={cx - eyeGap - 2} y={eyeY - 4.5} width="4" height="9" rx="2" fill={ink} />
            <rect x={cx + eyeGap - 2} y={eyeY - 4.5} width="4" height="9" rx="2" fill={ink} />
          </>
        )}
        {mouth === 0 ? (
          <path d={`M${cx - 9} ${eyeY + 13} q9 8 18 0`} stroke={ink} strokeWidth="3.2" fill="none" strokeLinecap="round" />
        ) : mouth === 1 ? (
          <path d={`M${cx - 7} ${eyeY + 15} h14`} stroke={ink} strokeWidth="3.2" strokeLinecap="round" />
        ) : (
          <ellipse cx={cx} cy={eyeY + 15} rx="5" ry="4" fill={ink} />
        )}
      </g>
    </svg>
  );
}

/** A chosen drawn picture is saved as "gen:f:<seed>" (a face) or "gen:p:<seed>" (a
 *  pattern) in place of an uploaded picture's address. */
export const GEN_RE = /^gen:[fp]:[a-z0-9]{4,16}$/;

export function GenPicture({ value }: { value: string }) {
  const [, kind, seed] = value.split(":");
  return kind === "f" ? <GenFace seed={seed} /> : <GenAvatar seed={seed} />;
}

/** A fresh random seed for the picker. */
export function newSeed() {
  return Math.random().toString(36).slice(2, 10);
}
