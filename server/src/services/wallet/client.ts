export interface LocalizedString {
  defaultValue: { language: string; value: string };
}

export interface WalletImage {
  sourceUri: { uri: string };
  contentDescription: LocalizedString;
}

export interface WalletTextModule {
  id: string;
  header: string;
  body: string;
}

export interface WalletMessage {
  header: string;
  body: string;
  messageType: 'TEXT_AND_NOTIFY';
}

export interface LoyaltyClass {
  id: string;
  issuerName: string;
  programName: string;
  textModulesData: WalletTextModule[];
  reviewStatus: 'UNDER_REVIEW';
  hexBackgroundColor: string;
  programLogo: { sourceUri: { uri: string }; contentDescription: LocalizedString };
}

export interface LoyaltyObjectPatch {
  accountName?: string;
  loyaltyPoints: { label: string; balance: { string: string } };
  textModulesData: WalletTextModule[];
  /** Image when N=5; `null` on PATCH clears a previous hero (Google patch delete semantics). Omitted on insert when N≠5. */
  heroImage?: WalletImage | null;
}

export interface LoyaltyObject extends LoyaltyObjectPatch {
  id: string;
  classId: string;
  state: 'ACTIVE';
  accountName: string;
  barcode: { type: 'QR_CODE'; value: string; alternateText: string };
}

export interface WalletClient {
  /** Create the class, or update it if it already exists. */
  ensureClass(cls: LoyaltyClass): Promise<void>;
  /** Create the object, or update it if it already exists. */
  upsertObject(obj: LoyaltyObject): Promise<void>;
  patchObject(objectId: string, patch: LoyaltyObjectPatch): Promise<void>;
  /** Show a message on the pass and push a phone notification. */
  addMessage(objectId: string, message: WalletMessage): Promise<void>;
}

export type WalletCall =
  | { method: 'ensureClass'; cls: LoyaltyClass }
  | { method: 'upsertObject'; obj: LoyaltyObject }
  | { method: 'patchObject'; objectId: string; patch: LoyaltyObjectPatch }
  | { method: 'addMessage'; objectId: string; message: WalletMessage };

/** In-memory client: records every call. Used in tests and GOOGLE_WALLET_MODE=mock. */
export class MockWalletClient implements WalletClient {
  readonly calls: WalletCall[] = [];
  /** Set to make every call reject (tests for sync failures). */
  failWith: Error | null = null;
  /** Set by GOOGLE_WALLET_MOCK_FAIL=1: only upsert and patch throw, so a running server can still stamp. */
  failMutations: Error | null = null;

  /** logCalls: print one summary line per call (local dev). Never prints barcode values. */
  constructor(private readonly logCalls = false) {}

  private record(call: WalletCall): void {
    if (this.failWith) throw this.failWith;
    if (this.failMutations && (call.method === 'upsertObject' || call.method === 'patchObject')) {
      throw this.failMutations;
    }
    this.calls.push(call);
    if (!this.logCalls) return;
    if (call.method === 'ensureClass') {
      console.info(`[wallet:mock] ensureClass ${call.cls.id} ${call.cls.hexBackgroundColor}`);
    }
    else if (call.method === 'upsertObject') {
      const hero = call.obj.heroImage?.sourceUri.uri ?? 'none';
      console.info(`[wallet:mock] upsertObject ${call.obj.id} ${call.obj.loyaltyPoints.balance.string} ${hero}`);
    } else if (call.method === 'addMessage') {
      console.info(`[wallet:mock] addMessage ${call.objectId} "${call.message.header}"`);
    } else {
      const hero = call.patch.heroImage === null ? 'none' : (call.patch.heroImage?.sourceUri.uri ?? '');
      console.info(`[wallet:mock] patchObject ${call.objectId} ${call.patch.loyaltyPoints.balance.string} ${hero}`.trimEnd());
    }
  }

  async ensureClass(cls: LoyaltyClass): Promise<void> {
    this.record({ method: 'ensureClass', cls });
  }

  async upsertObject(obj: LoyaltyObject): Promise<void> {
    this.record({ method: 'upsertObject', obj });
  }

  async patchObject(objectId: string, patch: LoyaltyObjectPatch): Promise<void> {
    this.record({ method: 'patchObject', objectId, patch });
  }

  async addMessage(objectId: string, message: WalletMessage): Promise<void> {
    this.record({ method: 'addMessage', objectId, message });
  }

  callsOf<M extends WalletCall['method']>(method: M): Array<Extract<WalletCall, { method: M }>> {
    return this.calls.filter((c): c is Extract<WalletCall, { method: M }> => c.method === method);
  }
}

const API_BASE = 'https://walletobjects.googleapis.com/walletobjects/v1';

export class WalletApiError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'WalletApiError';
  }
}

export interface GoogleWalletClientOptions {
  getAccessToken: () => Promise<string>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Real Google Wallet REST client. Error messages carry status + Google's message only, never tokens. */
export class GoogleWalletClient implements WalletClient {
  private readonly getAccessToken: () => Promise<string>;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(opts: GoogleWalletClientOptions) {
    this.getAccessToken = opts.getAccessToken;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 8000;
  }

  private async request(method: 'POST' | 'PATCH', path: string, body: unknown): Promise<void> {
    const token = await this.getAccessToken();
    const res = await this.fetchImpl(`${API_BASE}/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (res.ok) return;
    let detail = res.statusText;
    try {
      const json = (await res.json()) as { error?: { message?: string } };
      if (json.error?.message) detail = json.error.message;
    } catch {
      // non-JSON error body: keep statusText
    }
    throw new WalletApiError(res.status, `Google Wallet ${method} ${path.split('/')[0]} failed (${res.status}): ${detail}`);
  }

  private async insertOrPatch(kind: 'loyaltyClass' | 'loyaltyObject', id: string, body: unknown): Promise<void> {
    try {
      await this.request('POST', kind, body);
    } catch (err) {
      if (err instanceof WalletApiError && err.status === 409) {
        await this.request('PATCH', `${kind}/${encodeURIComponent(id)}`, body);
        return;
      }
      throw err;
    }
  }

  ensureClass(cls: LoyaltyClass): Promise<void> {
    return this.insertOrPatch('loyaltyClass', cls.id, cls);
  }

  upsertObject(obj: LoyaltyObject): Promise<void> {
    return this.insertOrPatch('loyaltyObject', obj.id, obj);
  }

  patchObject(objectId: string, patch: LoyaltyObjectPatch): Promise<void> {
    return this.request('PATCH', `loyaltyObject/${encodeURIComponent(objectId)}`, patch);
  }

  addMessage(objectId: string, message: WalletMessage): Promise<void> {
    return this.request('POST', `loyaltyObject/${encodeURIComponent(objectId)}/addMessage`, { message });
  }
}
