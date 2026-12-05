import { ApiError, enc, request } from "@/lib/api";

export type WalletSaveLink = { saveUrl: string; mock: boolean };

/**
 * `POST /api/public/restaurants/:slug/wallet/google` (docs/api.md, Google Wallet).
 * Needs the device token from QR sign-up. Kept out of api.ts so the landing entry stays small.
 * 503 WALLET_NOT_CONFIGURED, 404, 401, 429 and 502 all mean "no badge" for the caller.
 */
export function fetchWalletSaveLink(slug: string, deviceToken: string, signal?: AbortSignal): Promise<WalletSaveLink> {
  return request<WalletSaveLink>(`/api/public/restaurants/${enc(slug)}/wallet/google`, {
    method: "POST",
    token: deviceToken,
    signal,
  });
}

/** Failures that just hide the badge (never an error screen). */
export function isQuietWalletError(error: unknown): boolean {
  return error instanceof ApiError || (error as Error)?.name === "AbortError";
}
