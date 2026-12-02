/**
 * Counter phone entry (DESIGN.md §11.2). The server normalizes (default region +355, see
 * server/src/utils/phone.ts); the client only decides WHEN a number is complete enough to
 * search on its own, so a half-typed number never shows a "not found" guess.
 */
const PLUS_OR_00 = /^\s*(\+|00)/;

export function phoneDigits(value: string): string {
  return value.replace(/\D/g, "");
}

export function hasInvalidChars(value: string): boolean {
  return /[^\d\s\-().+]/.test(value);
}

/** True when the number looks complete: search by itself (debounced). */
export function isAutoSearchReady(value: string): boolean {
  if (hasInvalidChars(value)) return false;
  const digits = phoneDigits(value);
  if (PLUS_OR_00.test(value)) {
    const intl = value.trim().startsWith("00") ? digits.slice(2) : digits;
    // +355 mobiles are 9 digits after the country code; other countries: be lenient.
    return intl.startsWith("355") ? intl.length >= 12 : intl.length >= 10;
  }
  if (digits.startsWith("0")) return digits.length >= 10; // 069 123 4567
  return digits.length >= 9; // 69 123 4567
}

/** Enter / Go: allow shorter (landline) numbers too. */
export function isSubmittable(value: string): boolean {
  return !hasInvalidChars(value) && phoneDigits(value).length >= 8;
}

/** Stable key so the same number is never looked up twice in a row. */
export function phoneKey(value: string): string {
  return (PLUS_OR_00.test(value) ? "+" : "") + phoneDigits(value);
}

/** +355691234567 -> "+355 69 123 4567" (other shapes returned unchanged). */
export function formatE164(e164: string): string {
  const m = /^\+355(\d{2})(\d{3})(\d{4})$/.exec(e164);
  return m ? `+355 ${m[1]} ${m[2]} ${m[3]}` : e164;
}
