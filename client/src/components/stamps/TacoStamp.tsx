/**
 * Serendiville "Fill the taco" stamp (B-taco, DESIGN.md §13.2): filled = a loaded taco, empty = a dashed
 * empty shell. Original [PH] SVG (same paths as the Wallet heroes, site-surface colours). Decorative:
 * the grid that holds it carries the label. Reads at 40px.
 */
const BURGUNDY = "#7A1F2B";
const BUTTER = "#F5D77A";
const BUTTER_DEEP = "#E2B94E";
const OLIVE = "#6B7A3A";
const SHELL = "M8 50 H92 A42 40 0 0 1 8 50 Z";
const LETTUCE =
  "M12 52 C6 44 12 36 19 40 C18 30 28 26 32 34 C36 24 47 25 49 34 C53 26 63 27 64 36 C70 30 80 33 78 42 C86 40 92 47 88 52 Z";

export function TacoStamp({ filled, size }: { filled: boolean; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill="none" aria-hidden="true" focusable="false">
      <g transform="rotate(-34 50 56)">
        {filled ? (
          <>
            <path d={LETTUCE} fill={OLIVE} stroke={BURGUNDY} strokeWidth={2.2} strokeLinejoin="round" />
            <circle cx="30" cy="42" r="5.8" fill={BURGUNDY} stroke={BURGUNDY} strokeWidth="1.5" />
            <circle cx="49" cy="40" r="6.2" fill={BURGUNDY} stroke={BURGUNDY} strokeWidth="1.5" />
            <circle cx="68" cy="44" r="5.2" fill={BURGUNDY} stroke={BURGUNDY} strokeWidth="1.5" />
            <path d="M20 47 l4 5 M38 48 l4 5 M58 49 l5 4 M76 48 l3 5" stroke={BUTTER} strokeWidth="3.2" strokeLinecap="round" />
            <path d={SHELL} fill={BUTTER} stroke={BURGUNDY} strokeWidth="3" strokeLinejoin="round" />
            <path d="M19 55 A31 29 0 0 0 81 55" stroke={BUTTER_DEEP} strokeWidth="3.2" strokeLinecap="round" />
          </>
        ) : (
          <>
            <path d={SHELL} {...DASH} />
            <path d="M20 50 A30 28 0 0 0 80 50" {...DASH} opacity=".45" />
          </>
        )}
      </g>
    </svg>
  );
}

const DASH = {
  stroke: BURGUNDY,
  strokeOpacity: 0.72,
  strokeWidth: 3.2,
  strokeDasharray: "6 4.5",
  strokeLinejoin: "round",
  strokeLinecap: "round",
  fill: "none",
} as const;

/** Decorative backdrop for the B-taco hero: a loose scatter of dashed cream shells on the burgundy band. */
const SCATTER: [number, number, number, number][] = [
  [28, 20, 0.62, -12], [128, 4, 0.5, 18], [236, 26, 0.7, -6], [330, 8, 0.55, 14],
  [396, 70, 0.6, -20], [-6, 96, 0.5, 10], [88, 112, 0.42, -16], [290, 118, 0.46, 8],
];

export function TacoHeroPattern() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className="absolute inset-0 size-full"
      viewBox="0 0 440 240"
      preserveAspectRatio="xMidYMin slice"
      fill="none"
    >
      {SCATTER.map(([x, y, k, rot], i) => (
        <g key={i} transform={`translate(${x} ${y}) scale(${k * 1.6}) rotate(${rot} 50 56)`} opacity=".2">
          <g transform="rotate(-34 50 56)">
            <path d={SHELL} {...HERO_DASH} />
            <path d="M20 50 A30 28 0 0 0 80 50" {...HERO_DASH} />
          </g>
        </g>
      ))}
    </svg>
  );
}

const HERO_DASH = { ...DASH, stroke: "#FFF7E8", strokeOpacity: 1 } as const;
