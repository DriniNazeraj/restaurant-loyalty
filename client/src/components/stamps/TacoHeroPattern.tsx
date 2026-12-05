import { DASH, SHELL } from "@/components/stamps/taco-art";

/** Decorative backdrop for the B-taco hero: a loose scatter of dashed cream shells on the burgundy band. */
const SCATTER: [number, number, number, number][] = [
  [28, 20, 0.62, -12], [128, 4, 0.5, 18], [236, 26, 0.7, -6], [330, 8, 0.55, 14],
  [396, 70, 0.6, -20], [-6, 96, 0.5, 10], [88, 112, 0.42, -16], [290, 118, 0.46, 8],
];

export default function TacoHeroPattern() {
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
