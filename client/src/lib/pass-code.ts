/** Google Wallet pass QR value (docs/api.md): `rlp_` + 32 URL-safe base64 characters. */
export const PASS_CODE_RE = /^rlp_[A-Za-z0-9_-]{32}$/;

export type ScanKind = "pass" | "table" | "other";

/** Tells a customer's pass QR from the table QR (a /r/:slug link) and from anything else. */
export function classifyScan(raw: string): ScanKind {
  const value = raw.trim();
  if (PASS_CODE_RE.test(value)) return "pass";
  if (/^https?:\/\//i.test(value) || /\/r\/[^/\s]+/.test(value)) return "table";
  return "other";
}
