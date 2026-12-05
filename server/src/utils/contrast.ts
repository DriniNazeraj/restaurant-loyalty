/** WCAG 2.x sRGB relative-luminance channel threshold. */
const LINEARIZE_THRESHOLD = 0.03928;

function parseHexColor(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return null;
  const n = Number.parseInt(m[1]!, 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function srgbChannel(byte: number): number {
  const s = byte / 255;
  return s <= LINEARIZE_THRESHOLD ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(rgb: [number, number, number]): number {
  return 0.2126 * srgbChannel(rgb[0]) + 0.7152 * srgbChannel(rgb[1]) + 0.0722 * srgbChannel(rgb[2]);
}

/** WCAG 2 contrast ratio of two #RRGGBB colours, or null if either is not a 6-digit hex. */
export function contrastRatio(hexA: string, hexB: string): number | null {
  const a = parseHexColor(hexA);
  const b = parseHexColor(hexB);
  if (!a || !b) return null;
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Dark grey used when the restaurant colour cannot carry white text (DESIGN.md §12.4b). */
export const PASS_BACKGROUND_FALLBACK = '#1A1A1A';
const WHITE = '#FFFFFF';
const MIN_WHITE_CONTRAST = 4.5;

/**
 * Background for a Google Wallet class: the restaurant brand colour, or `#1A1A1A`
 * when it is missing/invalid or its contrast against white text is below 4.5:1.
 */
export function passBackgroundColor(brandColor: string): string {
  const ratio = contrastRatio(brandColor, WHITE);
  if (ratio === null || ratio < MIN_WHITE_CONTRAST) return PASS_BACKGROUND_FALLBACK;
  return brandColor;
}
