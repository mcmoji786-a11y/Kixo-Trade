/* The Kixo brand (see public/brand): x is risky and grey, o is clear and green.
 * Drawn inline so it stays sharp at every size and never needs a font. */

const INK = "#F5F4EF";
const X = "#8A8F8A";
const O = "#1DBF73";

/** The app icon: x and o on the terminal-black tile. For small places like the sidebar. */
export function KixoMark({ size = 20, className = "" }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className={`shrink-0 ${className}`} aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#111311" />
      <path d="M12.1 26.5L23.1 37.5M23.1 26.5L12.1 37.5" stroke={X} strokeWidth="5.5" strokeLinecap="round" />
      <circle cx="42.6" cy="32" r="8.5" fill="none" stroke={O} strokeWidth="6" />
    </svg>
  );
}

/** Just the x o, without the tile, cropped tight: for the sidebar rail, where the tile's
 *  dark edge would only make the symbol look small. `width` is its width (height is half). */
export function KixoGlyphs({ width = 44, className = "" }: { width?: number; className?: string }) {
  return (
    <svg viewBox="8 20 48 24" width={width} height={width / 2} className={`shrink-0 ${className}`} aria-hidden="true">
      <path d="M12.1 26.5L23.1 37.5M23.1 26.5L12.1 37.5" stroke={X} strokeWidth="5.5" strokeLinecap="round" />
      <circle cx="42.6" cy="32" r="8.5" fill="none" stroke={O} strokeWidth="6" />
    </svg>
  );
}

/** The kixo wordmark, for headers and footers. `size` is its height; it never goes below
 *  the brand's 72px minimum width. Pass ink="#111311" on light backgrounds. */
export function KixoLogo({ size = 24, ink = INK, className = "" }: { size?: number; ink?: string; className?: string }) {
  const h = Math.max(size, 28);
  return (
    <svg viewBox="0 0 105 41" height={h} width={(h * 105) / 41} className={`shrink-0 ${className}`} role="img" aria-label="Kixo">
      <g fill={ink}>
        <rect x="0" y="0" width="7" height="40" />
        <path d="M7 27L19 12H28.5L7 38.5Z" />
        <path d="M14 29L19 23.5L30 40H21Z" />
        <rect x="34" y="12" width="7" height="28" />
        <rect x="34" y="1" width="7" height="7" />
      </g>
      <path d="M45.46 12H53.87L72.54 40H64.13Z M64.13 12H72.54L53.87 40H45.46Z" fill={X} />
      <circle cx="90.5" cy="26" r="10.5" fill="none" stroke={O} strokeWidth="7" />
    </svg>
  );
}
