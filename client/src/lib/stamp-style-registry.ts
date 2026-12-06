/**
 * Per-restaurant stamp / Wallet hero styles (DESIGN.md §13.2 / §14). Picked by the restaurant's
 * `walletHeroStyle` value, never by slug. Null, missing or unknown values mean the default look
 * (the active theme, unchanged). Pure data + helpers: no DOM, no "@/" imports, so it is unit-testable.
 *
 * `B-taco-photo` is the Restaurant photo Wallet pass (bg #2A1A14). The site look is the same as
 * `B-taco`; only the Wallet hero files differ.
 */
export const WALLET_HERO_STYLE_IDS = ["B-taco", "B-taco-photo"] as const;
export type WalletHeroStyleId = (typeof WALLET_HERO_STYLE_IDS)[number];

export const STAMP_STYLE_IDS = ["B-taco"] as const;
export type StampStyleId = (typeof STAMP_STYLE_IDS)[number];

const SITE_THEME: Record<WalletHeroStyleId, StampStyleId> = {
  "B-taco": "B-taco",
  "B-taco-photo": "B-taco",
};

export function isWalletHeroStyleId(value: unknown): value is WalletHeroStyleId {
  return typeof value === "string" && (WALLET_HERO_STYLE_IDS as readonly string[]).includes(value);
}

/** The Wallet style key itself (`"B-taco"` / `"B-taco-photo"`), or null if unknown. */
export function resolveWalletHeroStyle(value: unknown): WalletHeroStyleId | null {
  return isWalletHeroStyleId(value) ? value : null;
}

/** The site theme to apply. `"B-taco-photo"` resolves to `"B-taco"`. */
export function resolveStampStyle(value: unknown): StampStyleId | null {
  const hero = resolveWalletHeroStyle(value);
  return hero ? SITE_THEME[hero] : null;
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
