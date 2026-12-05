/** Shared B-taco art constants (DESIGN.md §13.2). */
export const BURGUNDY = "#7A1F2B";
export const SHELL = "M8 50 H92 A42 40 0 0 1 8 50 Z";

export const DASH = {
  stroke: BURGUNDY,
  strokeOpacity: 0.72,
  strokeWidth: 3.2,
  strokeDasharray: "6 4.5",
  strokeLinejoin: "round",
  strokeLinecap: "round",
  fill: "none",
} as const;
