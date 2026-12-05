import { generateKeyPairSync } from 'node:crypto';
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

function parseServiceAccount(b64: string): { client_email: string; private_key: string } {
  try {
    const json = JSON.parse(Buffer.from(b64, 'base64').toString('utf8')) as Record<string, unknown>;
    if (typeof json.client_email === 'string' && typeof json.private_key === 'string') {
      return { client_email: json.client_email, private_key: json.private_key };
    }
  } catch {
    // fall through to the generic error below
  }
  throw new Error('GOOGLE_WALLET_SA_KEY_B64 must be the base64 of a service account JSON key (client_email + private_key)');
}

/**
 * Picks the wallet implementation from env:
 *  - GOOGLE_WALLET_MODE=mock                          -> in-memory mock
 *  - GOOGLE_WALLET_ISSUER_ID + GOOGLE_WALLET_SA_KEY_B64 -> real Google client
 *  - otherwise                                        -> null (wallet disabled, save-link returns 503)
 */
export function loadWalletRuntime(env: NodeJS.ProcessEnv, fallbackBaseUrl: string): WalletRuntime | null {
  const publicBaseUrl = (env.PUBLIC_BASE_URL || fallbackBaseUrl).replace(/\/+$/, '');
  const origins = (env.GOOGLE_WALLET_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const resolvedOrigins = origins.length > 0 ? origins : [originOf(publicBaseUrl)];

  if (env.GOOGLE_WALLET_MODE === 'mock') {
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

  const sa = parseServiceAccount(keyB64);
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
