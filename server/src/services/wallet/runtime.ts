import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { JWT } from 'google-auth-library';
import { GoogleWalletClient, MockWalletClient, type WalletClient } from './client.js';

const WALLET_SCOPE = 'https://www.googleapis.com/auth/wallet_object.issuer';

export interface WalletRuntime {
  client: WalletClient;
  issuerId: string;
  /** Service-account identity used to sign the save-to-wallet JWT. */
  clientEmail: string;
  privateKey: string;
  origins: string[];
  /** Public origin Google fetches logo images from. */
  publicBaseUrl: string;
  /** True for GOOGLE_WALLET_MODE=mock: nothing is sent to Google and links are fake. */
  mock: boolean;
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url.replace(/\/+$/, '');
  }
}

let warnedUnknownMode = false;

/** Test hook: clear the once-only unknown-mode warning. */
export function resetWalletRuntimeLogState(): void {
  warnedUnknownMode = false;
}

function parseWalletMode(raw: string | undefined): { mode: 'mock' | 'unset' | 'unknown'; raw: string } {
  if (raw === undefined) return { mode: 'unset', raw: '' };
  const trimmed = raw.trim();
  if (trimmed === '') return { mode: 'unset', raw: '' };
  if (trimmed.toLowerCase() === 'mock') return { mode: 'mock', raw: trimmed };
  return { mode: 'unknown', raw: trimmed };
}

export function isHttpsOrigin(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

function parseServiceAccount(b64: string): { client_email: string; private_key: string } {
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
  } catch {
    throw new Error('GOOGLE_WALLET_SA_KEY_B64 must be the base64 of a service account JSON key');
  }
  if (
    typeof json !== 'object' ||
    json === null ||
    typeof (json as { client_email?: unknown }).client_email !== 'string' ||
    !(json as { client_email: string }).client_email ||
    typeof (json as { private_key?: unknown }).private_key !== 'string' ||
    !(json as { private_key: string }).private_key
  ) {
    throw new Error('GOOGLE_WALLET_SA_KEY_B64 JSON must include client_email and private_key');
  }
  const client_email = (json as { client_email: string }).client_email;
  const private_key = (json as { private_key: string }).private_key;
  try {
    createPrivateKey(private_key);
  } catch {
    throw new Error('GOOGLE_WALLET_SA_KEY_B64 private_key is not a usable PEM key');
  }
  return { client_email, private_key };
}

/**
 * Picks the wallet implementation from env:
 *  - GOOGLE_WALLET_MODE=mock (any case, trimmed)      -> in-memory mock
 *  - GOOGLE_WALLET_ISSUER_ID + GOOGLE_WALLET_SA_KEY_B64 -> real Google client, after startup checks
 *  - otherwise, or if real-mode checks fail           -> null (wallet disabled, save-link returns 503)
 *
 * Real-mode checks: the service account JSON must parse and have a usable private key,
 * and PUBLIC_BASE_URL (or its fallback) must be https. Failures are logged without secrets
 * and never throw, so a bad key cannot crash the server.
 */
export function loadWalletRuntime(env: NodeJS.ProcessEnv, fallbackBaseUrl: string): WalletRuntime | null {
  const publicBaseUrl = (env.PUBLIC_BASE_URL || fallbackBaseUrl).replace(/\/+$/, '');
  const origins = (env.GOOGLE_WALLET_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const resolvedOrigins = origins.length > 0 ? origins : [originOf(publicBaseUrl)];

  const parsedMode = parseWalletMode(env.GOOGLE_WALLET_MODE);
  if (parsedMode.mode === 'unknown' && !warnedUnknownMode) {
    warnedUnknownMode = true;
    console.warn(
      `GOOGLE_WALLET_MODE=${JSON.stringify(parsedMode.raw)} is not recognised; use "mock" or leave it unset. Continuing without forcing mock mode.`
    );
  }

  if (parsedMode.mode === 'mock') {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const client = new MockWalletClient(true);
    if (env.GOOGLE_WALLET_MOCK_FAIL === '1') {
      client.failMutations = new Error('GOOGLE_WALLET_MOCK_FAIL');
    }
    return {
      client,
      issuerId: env.GOOGLE_WALLET_ISSUER_ID || 'mock-issuer',
      clientEmail: 'mock-wallet@mock.invalid',
      privateKey,
      origins: resolvedOrigins,
      publicBaseUrl,
      mock: true,
    };
  }

  const issuerId = env.GOOGLE_WALLET_ISSUER_ID;
  const keyB64 = env.GOOGLE_WALLET_SA_KEY_B64;
  if (!issuerId || !keyB64) return null;

  let sa: { client_email: string; private_key: string };
  try {
    sa = parseServiceAccount(keyB64);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'GOOGLE_WALLET_SA_KEY_B64 is invalid';
    console.error(`Google Wallet is not configured: ${message}`);
    return null;
  }

  if (!isHttpsOrigin(publicBaseUrl)) {
    console.error('Google Wallet is not configured: PUBLIC_BASE_URL must be a public https origin');
    return null;
  }

  const auth = new JWT({ email: sa.client_email, key: sa.private_key, scopes: [WALLET_SCOPE] });
  return {
    client: new GoogleWalletClient({
      getAccessToken: async () => {
        const { token } = await auth.getAccessToken();
        if (!token) throw new Error('Google auth returned no access token');
        return token;
      },
    }),
    issuerId,
    clientEmail: sa.client_email,
    privateKey: sa.private_key,
    origins: resolvedOrigins,
    publicBaseUrl,
    mock: false,
  };
}
