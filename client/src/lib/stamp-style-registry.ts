/**
 * Per-restaurant stamp styles (DESIGN.md §13.2). A style is picked by the restaurant's
 * `stampStyle` value, never by slug. Null, missing or unknown values mean the default look
 * (the active theme, unchanged). Pure data + helpers: no DOM, no "@/" imports, so it is unit-testable.
 */
export const STAMP_STYLE_IDS = ["B-taco"] as const;
export type StampStyleId = (typeof STAMP_STYLE_IDS)[number];

export function resolveStampStyle(value: unknown): StampStyleId | null {
  return typeof value === "string" && (STAMP_STYLE_IDS as readonly string[]).includes(value)
    ? (value as StampStyleId)
    : null;
}

/** Rows for the stamp grid: 5 → 3+2 (§13.2), up to 8 → two even rows, 9+ → rows of 5. */
export function stampRows(total: number): number[] {
  const n = Math.max(0, Math.floor(total));
  if (n <= 3) return n ? [n] : [];
  if (n <= 8) return [Math.ceil(n / 2), Math.floor(n / 2)];
  const rows: number[] = [];
  for (let left = n; left > 0; left -= 5) rows.push(Math.min(5, left));
  return rows;
}

/** Wallet hero path (client public/). Back end owns which path the pass uses. */
export function walletHeroPath(style: StampStyleId, total: number, filled: number): string {
  return `/wallet/${style}/stamps-${total}-${filled}.png`;
}
