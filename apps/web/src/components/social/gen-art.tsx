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
export const GEN_RE = /^gen:[fpc]:[a-z0-9]{4,16}$/;

export function GenPicture({ value }: { value: string }) {
  const [, kind, seed] = value.split(":");
  return kind === "c" ? <GenCharacter seed={seed} /> : kind === "f" ? <GenFace seed={seed} /> : <GenAvatar seed={seed} />;
}

/** A fresh random seed for the picker. */
export function newSeed() {
  return Math.random().toString(36).slice(2, 10);
}

const SKIN = ["#f6d2b3", "#eab68e", "#d39a6a", "#b0784c", "#8a5a3a", "#5f3d29"];
const HAIR = ["#1d1b1a", "#3b2a20", "#6b4428", "#b9824a", "#e7c27d", "#d9dde0", "#2f6f5e", "#c2563b"];

/** A trader character drawn from a seed: a head with hair (or a cap, beanie or
 *  headphones), eyes (some wear sunglasses), a mouth and a shirt, over a coloured ground
 *  from green, cyan, blue or amber. Every handle gets its own. */
export function GenCharacter({ seed }: { seed: string }) {
  const r = seeded(`c:${seed}`);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const groundHue = r() < 0.18 ? 28 + Math.floor(r() * 18) : 150 + Math.floor(r() * 60);
  const ground = `hsl(${groundHue} 45% ${22 + Math.floor(r() * 12)}%)`;
  const ground2 = `hsl(${groundHue} 50% ${34 + Math.floor(r() * 10)}%)`;
  const skin = pick(SKIN);
  const hair = pick(HAIR);
  const rawShirt = (groundHue + 140 + Math.floor(r() * 80)) % 360;
  const shirt = `hsl(${rawShirt >= 250 && rawShirt <= 310 ? 200 : rawShirt} 55% 52%)`;
  const hairStyle = Math.floor(r() * 5);
  const extra = r();
  const eyes = r() < 0.2 ? "shades" : pick(["dot", "dot", "happy", "wide"]);
  const mouth = pick(["smile", "grin", "flat", "smirk"]);
  const blush = r() < 0.35;
  const ink = "#1a1d1c";
  const hat = hair === "#d9dde0" ? "#c2563b" : "#d9dde0";
  return (
    <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full" aria-hidden="true">
      <rect width="100" height="100" fill={ground} />
      <circle cx="82" cy="18" r="26" fill={ground2} opacity="0.55" />
      <path d="M14 100c2-20 17-30 36-30s34 10 36 30z" fill={shirt} />
      <rect x="43" y="60" width="14" height="13" rx="5" fill={skin} />
      {hairStyle === 2 && <path d="M27 46c0-20 12-29 23-29s23 9 23 29v20c-4-6-6-14-6-22H33c0 8-2 16-6 22z" fill={hair} />}
      <circle cx="28.5" cy="48" r="4.5" fill={skin} />
      <circle cx="71.5" cy="48" r="4.5" fill={skin} />
      <ellipse cx="50" cy="45" rx="21" ry="23" fill={skin} />
      {hairStyle === 0 && <path d="M29 42c0-14 9-22 21-22s21 8 21 22c-6-7-14-10-21-10s-15 3-21 10z" fill={hair} />}
      {hairStyle === 1 && <path d="M29 41l4-14 6 7 5-10 6 9 6-9 5 10 6-7 4 14c-7-5-14-7-21-7s-14 2-21 7z" fill={hair} />}
      {hairStyle === 2 && <path d="M29 40c1-13 10-20 21-20s20 7 21 20c-5-6-13-9-21-9s-16 3-21 9z" fill={hair} />}
      {hairStyle === 3 && (
        <>
          <path d="M29 41c0-13 9-21 21-21s21 8 21 21c-6-6-14-9-21-9s-15 3-21 9z" fill={hair} />
          <circle cx="50" cy="17" r="7" fill={hair} />
        </>
      )}
      {hairStyle === 4 && (
        <g fill={hair}>
          {[30, 37, 44, 51, 58, 65, 70].map((x, i) => (
            <circle key={x} cx={x} cy={i % 2 ? 26 : 30} r="7" />
          ))}
        </g>
      )}
      {extra < 0.22 ? (
        <>
          <path d="M28 37c0-13 10-19 22-19s22 6 22 19z" fill={shirt} />
          <path d="M44 36h36c2 0 2 4 0 4H44z" fill={shirt} />
          <circle cx="50" cy="19" r="2.5" fill={ink} opacity="0.35" />
        </>
      ) : extra < 0.36 ? (
        <>
          <path d="M28 38c0-14 10-21 22-21s22 7 22 21z" fill={hat} />
          <rect x="27" y="34" width="46" height="7" rx="3.5" fill={hat} opacity="0.8" />
        </>
      ) : extra < 0.5 ? (
        <>
          <path d="M26 46c0-17 11-27 24-27s24 10 24 27" stroke={ink} strokeWidth="3.5" fill="none" />
          <rect x="21" y="41" width="9" height="15" rx="4.5" fill={ink} />
          <rect x="70" y="41" width="9" height="15" rx="4.5" fill={ink} />
        </>
      ) : null}
      {eyes === "shades" ? (
        <>
          <rect x="33" y="40" width="15" height="9" rx="3" fill={ink} />
          <rect x="52" y="40" width="15" height="9" rx="3" fill={ink} />
          <path d="M48 43h4" stroke={ink} strokeWidth="2" />
          <path d="M36 42.5h4" stroke="#ffffff" strokeOpacity="0.55" strokeWidth="1.4" strokeLinecap="round" />
          <path d="M55 42.5h4" stroke="#ffffff" strokeOpacity="0.55" strokeWidth="1.4" strokeLinecap="round" />
        </>
      ) : eyes === "happy" ? (
        <>
          <path d="M37 45q4-5 8 0" stroke={ink} strokeWidth="2.6" fill="none" strokeLinecap="round" />
          <path d="M55 45q4-5 8 0" stroke={ink} strokeWidth="2.6" fill="none" strokeLinecap="round" />
        </>
      ) : (
        <>
          <ellipse cx="41" cy="45" rx={eyes === "wide" ? 3.4 : 2.6} ry={eyes === "wide" ? 4 : 3} fill={ink} />
          <ellipse cx="59" cy="45" rx={eyes === "wide" ? 3.4 : 2.6} ry={eyes === "wide" ? 4 : 3} fill={ink} />
          <circle cx="42" cy="43.8" r="0.9" fill="#fff" />
          <circle cx="60" cy="43.8" r="0.9" fill="#fff" />
        </>
      )}
      {blush && (
        <>
          <ellipse cx="36" cy="54" rx="4" ry="2.4" fill="#e86a5a" opacity="0.3" />
          <ellipse cx="64" cy="54" rx="4" ry="2.4" fill="#e86a5a" opacity="0.3" />
        </>
      )}
      {mouth === "smile" && <path d="M43 56q7 6 14 0" stroke={ink} strokeWidth="2.6" fill="none" strokeLinecap="round" />}
      {mouth === "grin" && <path d="M42 55h16q-1 8-8 8t-8-8z" fill={ink} />}
      {mouth === "flat" && <path d="M44 57h12" stroke={ink} strokeWidth="2.6" strokeLinecap="round" />}
      {mouth === "smirk" && <path d="M44 57q8 3 13-3" stroke={ink} strokeWidth="2.6" fill="none" strokeLinecap="round" />}
    </svg>
  );
}
