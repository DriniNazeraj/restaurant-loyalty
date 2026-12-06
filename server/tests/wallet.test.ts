import { generateKeyPairSync } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Pool } from 'pg';
import '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { runReset } from '../src/db/reset.js';
import { createApp } from '../src/app.js';
import { GoogleWalletClient, MockWalletClient } from '../src/services/wallet/client.js';
import { loadWalletRuntime, resetWalletRuntimeLogState, type WalletRuntime } from '../src/services/wallet/runtime.js';
import { WalletService } from '../src/services/wallet/service.js';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ||
  'postgres://loyalty:loyalty_dev_password@localhost:5432/restaurant_loyalty_test';
const JWT_SECRET = 'test-jwt-secret-at-least-32-chars-long';
const SEED_PASSWORD = process.env.SEED_STAFF_PASSWORD || 'dev-staff-password-change-me';
const fixedNow = new Date('2026-11-26T12:00:00Z');
const PASS_RE = /^rlp_[A-Za-z0-9_-]{32}$/;

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

let pool: Pool;
let client: MockWalletClient;
let currentNow: Date;

function runtimeWith(c: MockWalletClient, mock: boolean): WalletRuntime {
  return {
    client: c,
    issuerId: 'test-issuer',
    clientEmail: 'wallet-sa@test-project.iam.gserviceaccount.com',
    privateKey,
    origins: ['https://rl.example'],
    publicBaseUrl: 'https://rl.example',
    mock,
  };
}

function buildApp(wallet: WalletRuntime | null) {
  return createApp({
    pool,
    jwtSecret: JWT_SECRET,
    clock: () => currentNow,
    disableRateLimit: true,
    wallet,
  });
}

let app: ReturnType<typeof createApp>;

async function loginAs(email: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, password: SEED_PASSWORD });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

async function signup(slug = 'demo-bistro', phone = '0692222222'): Promise<string> {
  const res = await request(app)
    .post(`/api/public/restaurants/${slug}/signups`)
    .send({ name: 'Wallet Tester', phone });
  expect(res.status).toBe(201);
  return res.body.deviceToken as string;
}

function saveLink(token: string | null, slug = 'demo-bistro') {
  const req = request(app).post(`/api/public/restaurants/${slug}/wallet/google`);
  return token ? req.set('Authorization', `Bearer ${token}`) : req;
}

async function contactIdByPhone(staffToken: string, phone: string): Promise<string> {
  const res = await request(app).get(`/api/contacts/by-phone?phone=${encodeURIComponent(phone)}`).set('Authorization', `Bearer ${staffToken}`);
  expect(res.status).toBe(200);
  return res.body.contact.id as string;
}

async function giveElenaAPass(): Promise<{ contactId: string; objectId: string; token: string }> {
  const staff = await loginAs('staff@demo-bistro.local');
  const contactId = await contactIdByPhone(staff, '0691001001');
  const restaurant = await pool.query<{ id: string }>(`SELECT id FROM restaurants WHERE slug = 'demo-bistro'`);
  const objectId = 'test-issuer.rl_demo-bistro_elena';
  const token = `rlp_${'e'.repeat(32)}`;
  await pool.query(
    `INSERT INTO wallet_passes (restaurant_id, contact_id, pass_token, object_id) VALUES ($1, $2, $3, $4)`,
    [restaurant.rows[0]!.id, contactId, token, objectId]
  );
  return { contactId, objectId, token };
}

const patchStrings = () => client.callsOf('patchObject').map((c) => c.patch.loyaltyPoints.balance.string);

describe('Google Wallet back end', () => {
  beforeAll(() => {
    pool = createPool(TEST_DB_URL);
  });
  afterAll(async () => {
    await pool.end();
  });
  beforeEach(async () => {
    currentNow = new Date(fixedNow.getTime());
    await runReset(TEST_DB_URL, SEED_PASSWORD, fixedNow);
    client = new MockWalletClient();
    app = buildApp(runtimeWith(client, true));
  });

  describe('POST /api/public/restaurants/:slug/wallet/google', () => {
    it('returns 503 WALLET_NOT_CONFIGURED when wallet is not configured and not in mock mode', async () => {
      const unconfigured = buildApp(null);
      const signupRes = await request(unconfigured)
        .post('/api/public/restaurants/demo-bistro/signups')
        .send({ name: 'No Wallet', phone: '0693333333' });
      const res = await request(unconfigured)
        .post('/api/public/restaurants/demo-bistro/wallet/google')
        .set('Authorization', `Bearer ${signupRes.body.deviceToken}`);
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('WALLET_NOT_CONFIGURED');
    });

    it('returns 404 for an unknown slug even when wallet is not configured', async () => {
      const unconfigured = buildApp(null);
      const res = await request(unconfigured).post('/api/public/restaurants/nope/wallet/google');
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('mock mode: returns an obviously fake save url with mock:true, creates class + object once', async () => {
      const token = await signup();
      const res = await saveLink(token);
      expect(res.status).toBe(200);
      expect(res.body.mock).toBe(true);
      expect(res.body.saveUrl).toMatch(/^https:\/\/mock-wallet\.invalid\/gp\/v\/save\/.+/);

      const [cls] = client.callsOf('ensureClass');
      expect(cls!.cls).toMatchObject({
        id: 'test-issuer.rl_demo-bistro',
        issuerName: '[PH] Demo Bistro',
        programName: 'Stamp Card',
        hexBackgroundColor: '#B83A22',
        textModulesData: [{ id: 'how', header: 'How It Works', body: 'One stamp per visit. 5 stamps = Free dessert [PH].' }],
        reviewStatus: 'UNDER_REVIEW',
        programLogo: { sourceUri: { uri: 'https://rl.example/wallet/logo.png' } },
      });
      const [obj] = client.callsOf('upsertObject');
      expect(obj!.obj).toMatchObject({
        classId: 'test-issuer.rl_demo-bistro',
        state: 'ACTIVE',
        accountName: 'Wallet Tester',
        loyaltyPoints: { label: 'Stamps', balance: { string: '0 / 5' } },
        barcode: { type: 'QR_CODE' },
      });
      expect(obj!.obj.barcode.value).toMatch(PASS_RE);
      expect(obj!.obj.id).toMatch(/^test-issuer\.rl_demo-bistro_[0-9a-f]{24}$/);
      expect(obj!.obj.heroImage?.sourceUri.uri).toBe('https://rl.example/wallet/stamps-5-0.png');
      expect(JSON.stringify(obj)).not.toContain('692222222');

      const again = await saveLink(token);
      expect(again.status).toBe(200);
      const objs = client.callsOf('upsertObject');
      expect(objs[1]!.obj.id).toBe(obj!.obj.id);
      expect(objs[1]!.obj.barcode.value).toBe(obj!.obj.barcode.value);
      const rows = await pool.query(`SELECT 1 FROM wallet_passes`);
      expect(rows.rowCount).toBe(1);
    });

    it('401 for missing, garbage, or other-restaurant token; 404 for unknown slug', async () => {
      const token = await signup();
      expect((await saveLink(null)).status).toBe(401);
      const bad = await saveLink('x'.repeat(43));
      expect(bad.status).toBe(401);
      expect(bad.body.error.code).toBe('UNAUTHORIZED');
      expect((await saveLink('short')).status).toBe(401);
      expect((await saveLink(token, 'demo-pizzeria')).status).toBe(401);
      const missing = await saveLink(token, 'nope');
      expect(missing.status).toBe(404);
      expect(client.calls).toHaveLength(0);
    });

    it('signs the real save JWT (RS256) with the expected claims', async () => {
      const real = new MockWalletClient();
      app = buildApp(runtimeWith(real, false));
      const token = await signup();
      const res = await saveLink(token);
      expect(res.status).toBe(200);
      expect(res.body.mock).toBe(false);
      expect(res.body.saveUrl.startsWith('https://pay.google.com/gp/v/save/')).toBe(true);

      const signed = res.body.saveUrl.replace('https://pay.google.com/gp/v/save/', '') as string;
      const claims = jwt.verify(signed, publicKey, { algorithms: ['RS256'] }) as jwt.JwtPayload;
      const objectId = real.callsOf('upsertObject')[0]!.obj.id;
      expect(claims).toMatchObject({
        iss: 'wallet-sa@test-project.iam.gserviceaccount.com',
        aud: 'google',
        typ: 'savetowallet',
        origins: ['https://rl.example'],
        payload: { loyaltyObjects: [{ id: objectId }] },
      });
      expect(claims.payload.loyaltyClasses).toBeUndefined();
      expect(claims.iat).toEqual(expect.any(Number));
    });

    it('502 WALLET_UPSTREAM_ERROR when Google rejects the class/object, and records the error', async () => {
      const token = await signup();
      client.failWith = new Error('boom from google');
      const res = await saveLink(token);
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe('WALLET_UPSTREAM_ERROR');
      expect(JSON.stringify(res.body)).not.toContain('boom');
      const row = await pool.query<{ last_sync_error: string }>(`SELECT last_sync_error FROM wallet_passes`);
      expect(row.rows[0]!.last_sync_error).toBe('boom from google');
    });
  });

  describe('GET /api/contacts/by-pass', () => {
    it('returns the same shape as by-phone, rejects other restaurants and garbage, requires auth', async () => {
      const token = await signup();
      await saveLink(token);
      const code = client.callsOf('upsertObject')[0]!.obj.barcode.value;

      const staff = await loginAs('staff@demo-bistro.local');
      const byPass = await request(app).get(`/api/contacts/by-pass?code=${code}`).set('Authorization', `Bearer ${staff}`);
      const byPhone = await request(app).get('/api/contacts/by-phone?phone=0692222222').set('Authorization', `Bearer ${staff}`);
      expect(byPass.status).toBe(200);
      expect(byPass.body).toEqual(byPhone.body);
      expect(byPass.body.contact.name).toBe('Wallet Tester');
      expect(byPass.body.card).toMatchObject({ stampCount: 0, stampsRequired: 5 });

      const other = await loginAs('staff@demo-pizzeria.local');
      const cross = await request(app).get(`/api/contacts/by-pass?code=${code}`).set('Authorization', `Bearer ${other}`);
      expect(cross.status).toBe(404);

      const unknown = await request(app).get(`/api/contacts/by-pass?code=rlp_${'z'.repeat(32)}`).set('Authorization', `Bearer ${staff}`);
      expect(unknown.status).toBe(404);

      for (const garbage of ['', 'abc', "rlp_' OR 1=1 --", '+355692222222', `rlp_${'a'.repeat(200)}`]) {
        const res = await request(app).get(`/api/contacts/by-pass?code=${encodeURIComponent(garbage)}`).set('Authorization', `Bearer ${staff}`);
        expect(res.status, garbage).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
      const noCode = await request(app).get('/api/contacts/by-pass').set('Authorization', `Bearer ${staff}`);
      expect(noCode.status).toBe(400);

      expect((await request(app).get(`/api/contacts/by-pass?code=${code}`)).status).toBe(401);
    });
  });

  describe('rate limits', () => {
    it('limits save-link (15/min) and by-pass (30/min)', async () => {
      const limited = createApp({ pool, jwtSecret: JWT_SECRET, clock: () => currentNow, wallet: runtimeWith(client, true) });
      const link = (i: number) => request(limited).post('/api/public/restaurants/demo-bistro/wallet/google').set('X-Test', String(i));
      const statuses: number[] = [];
      for (let i = 0; i < 16; i++) statuses.push((await link(i)).status);
      expect(statuses.slice(0, 15).every((s) => s === 401)).toBe(true);
      expect(statuses[15]).toBe(429);

      const login = await request(limited).post('/api/auth/login').send({ email: 'staff@demo-bistro.local', password: SEED_PASSWORD });
      const auth = { Authorization: `Bearer ${login.body.token}` };
      const code = `rlp_${'q'.repeat(32)}`;
      let last = 0;
      for (let i = 0; i < 31; i++) last = (await request(limited).get(`/api/contacts/by-pass?code=${code}`).set(auth)).status;
      expect(last).toBe(429);
    });
  });

  describe('sync to the pass', () => {
    it('patches X/N and reward on stamp add, undo and give-reward (new card)', async () => {
      const { contactId, objectId } = await giveElenaAPass();
      const staff = await loginAs('staff@demo-bistro.local');
      const auth = { Authorization: `Bearer ${staff}` };

      const add = await request(app).post(`/api/contacts/${contactId}/stamps`).set(auth);
      expect(add.status).toBe(201);
      await vi.waitFor(() => expect(patchStrings()).toEqual(['4 / 5']));
      const first = client.callsOf('patchObject')[0]!;
      expect(first.objectId).toBe(objectId);
      expect(first.patch.textModulesData[0]).toMatchObject({ id: 'reward', header: 'Reward', body: 'Free dessert [PH] at 5 stamps' });
      // Elena was 3/5; the first stamp moves the hero 3 → 4
      expect(first.patch.heroImage?.sourceUri.uri).toBe('https://rl.example/wallet/stamps-5-4.png');
      expect(client.callsOf('addMessage')).toHaveLength(0);

      const undo = await request(app).post(`/api/contacts/${contactId}/stamps/undo`).set(auth);
      expect(undo.status).toBe(200);
      await vi.waitFor(() => expect(patchStrings()).toEqual(['4 / 5', '3 / 5']));
      expect(client.callsOf('patchObject')[1]!.patch.heroImage?.sourceUri.uri).toBe('https://rl.example/wallet/stamps-5-3.png');

      currentNow = new Date(fixedNow.getTime() + 120_000);
      expect((await request(app).post(`/api/contacts/${contactId}/stamps`).set(auth)).status).toBe(201);
      currentNow = new Date(fixedNow.getTime() + 240_000);
      expect((await request(app).post(`/api/contacts/${contactId}/stamps`).set(auth)).status).toBe(201);
      await vi.waitFor(() => expect(patchStrings()).toEqual(['4 / 5', '3 / 5', '4 / 5', '5 / 5']));
      expect(client.callsOf('patchObject')[3]!.patch.textModulesData[0]).toMatchObject({
        header: 'Reward Ready',
        body: 'Show this card to staff for your Free dessert [PH].',
      });
      // exactly one notification, on the stamp that filled the card
      await vi.waitFor(() => expect(client.callsOf('addMessage')).toHaveLength(1));
      expect(client.callsOf('addMessage')[0]).toMatchObject({
        objectId,
        message: { header: 'Your Reward Is Ready', body: 'Show your card for Free dessert [PH].', messageType: 'TEXT_AND_NOTIFY' },
      });

      const give = await request(app).post(`/api/contacts/${contactId}/stamps/give-reward`).set(auth);
      expect(give.status).toBe(200);
      await vi.waitFor(() => expect(patchStrings().at(-1)).toBe('0 / 5'));
      expect(client.callsOf('patchObject').at(-1)!.patch.heroImage?.sourceUri.uri).toBe('https://rl.example/wallet/stamps-5-0.png');
      expect(client.callsOf('addMessage')).toHaveLength(1);

      const row = await pool.query<{ last_sync_error: string | null; last_synced_at: Date | null }>(
        `SELECT last_sync_error, last_synced_at FROM wallet_passes WHERE contact_id = $1`,
        [contactId]
      );
      expect(row.rows[0]!.last_sync_error).toBeNull();
      expect(row.rows[0]!.last_synced_at).not.toBeNull();
    });

    it('a failing wallet sync does not fail the stamp and records last_sync_error; next good sync clears it', async () => {
      const { contactId } = await giveElenaAPass();
      const staff = await loginAs('staff@demo-bistro.local');
      const auth = { Authorization: `Bearer ${staff}` };
      client.failWith = new Error('wallet down');
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const add = await request(app).post(`/api/contacts/${contactId}/stamps`).set(auth);
      expect(add.status).toBe(201);
      expect(add.body.card.stampCount).toBe(4);
      await vi.waitFor(async () => {
        const row = await pool.query<{ last_sync_error: string | null }>(`SELECT last_sync_error FROM wallet_passes`);
        expect(row.rows[0]!.last_sync_error).toBe('wallet down');
      });
      expect(errSpy.mock.calls.flat().join(' ')).not.toContain('rlp_');
      errSpy.mockRestore();

      client.failWith = null;
      await request(app).post(`/api/contacts/${contactId}/stamps/undo`).set(auth);
      await vi.waitFor(async () => {
        const row = await pool.query<{ last_sync_error: string | null }>(`SELECT last_sync_error FROM wallet_passes`);
        expect(row.rows[0]!.last_sync_error).toBeNull();
      });
      expect(patchStrings()).toEqual(['3 / 5']);
    });

    it('makes no wallet call for a contact without a pass', async () => {
      const staff = await loginAs('staff@demo-bistro.local');
      const contactId = await contactIdByPhone(staff, '0691001001');
      const add = await request(app).post(`/api/contacts/${contactId}/stamps`).set('Authorization', `Bearer ${staff}`);
      expect(add.status).toBe(201);
      await new Promise((r) => setTimeout(r, 100));
      expect(client.calls).toHaveLength(0);
    });

    it('settings change (stampsRequired / reward title) patches the class and every pass of that restaurant', async () => {
      await giveElenaAPass();
      const owner = await loginAs('owner@demo-bistro.local');
      const res = await request(app)
        .patch('/api/restaurant/settings')
        .set('Authorization', `Bearer ${owner}`)
        .send({ stampsRequired: 6, stampRewardTitle: 'Free coffee' });
      expect(res.status).toBe(200);
      await vi.waitFor(() => expect(patchStrings()).toEqual(['3 / 6']));
      expect(client.callsOf('patchObject')[0]!.patch.textModulesData[0]!.body).toBe('Free coffee at 6 stamps');
      const [cls] = client.callsOf('ensureClass');
      expect(cls!.cls.textModulesData[0]!.body).toBe('One stamp per visit. 6 stamps = Free coffee.');
      // N left 5: the patch must send heroImage null so Google clears the leftover art
      expect(client.callsOf('patchObject')[0]!.patch.heroImage).toBeNull();
    });

    it('sends heroImage null when N changes away from 5, and restores the image when N returns to 5', async () => {
      const { contactId } = await giveElenaAPass();
      const owner = await loginAs('owner@demo-bistro.local');
      const auth = { Authorization: `Bearer ${owner}` };
      expect((await request(app).patch('/api/restaurant/settings').set(auth).send({ stampsRequired: 8 })).status).toBe(200);
      await vi.waitFor(() => expect(patchStrings()).toEqual(['3 / 8']));
      const cleared = client.callsOf('patchObject')[0]!;
      expect(cleared.patch.heroImage).toBeNull();
      expect(JSON.stringify(cleared.patch)).toContain('"heroImage":null');

      expect((await request(app).patch('/api/restaurant/settings').set(auth).send({ stampsRequired: 5 })).status).toBe(200);
      await vi.waitFor(() => expect(patchStrings().at(-1)).toBe('3 / 5'));
      expect(client.callsOf('patchObject').at(-1)!.patch.heroImage?.sourceUri.uri).toBe(
        'https://rl.example/wallet/stamps-5-3.png'
      );
    });
  });


    it('does not notify again when the pass is first saved on an already-full card', async () => {
      const token = await signup('demo-bistro', '0695555555');
      const staff = await loginAs('staff@demo-bistro.local');
      const auth = { Authorization: `Bearer ${staff}` };
      const contactId = await contactIdByPhone(staff, '0695555555');
      for (let i = 0; i < 5; i++) {
        const res = await request(app).post(`/api/contacts/${contactId}/stamps`).set(auth);
        expect(res.status).toBe(201);
        currentNow = new Date(currentNow.getTime() + 120_000);
      }
      expect((await request(app).get(`/api/contacts/by-phone?phone=0695555555`).set(auth)).body.card.rewardReady).toBe(true);

      const save = await saveLink(token);
      expect(save.status).toBe(200);
      expect(client.callsOf('addMessage')).toHaveLength(0);
      const marked = await pool.query<{ reward_notified_card_id: string | null }>(
        `SELECT reward_notified_card_id FROM wallet_passes WHERE contact_id = $1`,
        [contactId]
      );
      expect(marked.rows[0]!.reward_notified_card_id).toBeTruthy();

      const owner = await loginAs('owner@demo-bistro.local');
      expect(
        (await request(app).patch('/api/restaurant/settings').set('Authorization', `Bearer ${owner}`).send({ stampRewardTitle: 'Free tea' })).status
      ).toBe(200);
      await vi.waitFor(() => expect(client.callsOf('patchObject').length).toBeGreaterThan(0));
      expect(client.callsOf('addMessage')).toHaveLength(0);
    });

    it('clamps the pass to min(count, N)/N when the owner lowers N, notifies once, and does not re-notify after raising N', async () => {
      const { contactId } = await giveElenaAPass();
      const owner = await loginAs('owner@demo-bistro.local');
      const staff = await loginAs('staff@demo-bistro.local');
      const ownerAuth = { Authorization: `Bearer ${owner}` };
      const staffAuth = { Authorization: `Bearer ${staff}` };

      expect((await request(app).patch('/api/restaurant/settings').set(ownerAuth).send({ stampsRequired: 8 })).status).toBe(200);
      await vi.waitFor(() => expect(patchStrings().at(-1)).toBe('3 / 8'));

      for (let i = 0; i < 3; i++) {
        expect((await request(app).post(`/api/contacts/${contactId}/stamps`).set(staffAuth)).status).toBe(201);
        currentNow = new Date(currentNow.getTime() + 120_000);
      }
      const atSix = await request(app).get(`/api/contacts/by-phone?phone=0691001001`).set(staffAuth);
      expect(atSix.body.card).toMatchObject({ stampCount: 6, stampsRequired: 8, rewardReady: false });
      await vi.waitFor(() => expect(patchStrings().at(-1)).toBe('6 / 8'));

      expect((await request(app).patch('/api/restaurant/settings').set(ownerAuth).send({ stampsRequired: 5 })).status).toBe(200);
      await vi.waitFor(() => expect(patchStrings().at(-1)).toBe('5 / 5'));
      const lowered = client.callsOf('patchObject').at(-1)!;
      expect(lowered.patch.loyaltyPoints.balance.string).not.toBe('6 / 5');
      expect(lowered.patch.heroImage?.sourceUri.uri).toBe('https://rl.example/wallet/stamps-5-5.png');
      expect(lowered.patch.textModulesData[0]!.header).toBe('Reward Ready');
      await vi.waitFor(() => expect(client.callsOf('addMessage')).toHaveLength(1));

      const staffView = await request(app).get(`/api/contacts/by-phone?phone=0691001001`).set(staffAuth);
      expect(staffView.body.card).toMatchObject({ stampCount: 6, stampsRequired: 5, rewardReady: true });

      expect((await request(app).patch('/api/restaurant/settings').set(ownerAuth).send({ stampsRequired: 8 })).status).toBe(200);
      await vi.waitFor(() => expect(patchStrings().at(-1)).toBe('6 / 8'));
      expect(client.callsOf('addMessage')).toHaveLength(1);

      expect((await request(app).patch('/api/restaurant/settings').set(ownerAuth).send({ stampsRequired: 5 })).status).toBe(200);
      await vi.waitFor(() => expect(patchStrings().at(-1)).toBe('5 / 5'));
      expect(client.callsOf('addMessage')).toHaveLength(1);
    });

  describe('walletBackgroundColor', () => {
    it('re-patches the class and every pass, and falls back to brandColor when cleared', async () => {
      await giveElenaAPass();
      const owner = await loginAs('owner@demo-bistro.local');
      const auth = { Authorization: `Bearer ${owner}` };

      const beforeSet = client.callsOf('ensureClass').length;
      const set = await request(app).patch('/api/restaurant/settings').set(auth).send({ walletBackgroundColor: '#2A1A14' });
      expect(set.status).toBe(200);
      expect(set.body.restaurant.walletBackgroundColor).toBe('#2A1A14');
      expect(set.body.restaurant.brandColor).toBe('#B83A22');
      await vi.waitFor(() => expect(client.callsOf('ensureClass').length).toBeGreaterThan(beforeSet));
      expect(client.callsOf('ensureClass').at(-1)!.cls.hexBackgroundColor).toBe('#2A1A14');
      expect(client.callsOf('patchObject').length).toBeGreaterThan(0);

      const beforeLow = client.callsOf('ensureClass').length;
      const low = await request(app).patch('/api/restaurant/settings').set(auth).send({ walletBackgroundColor: '#FFFFFF' });
      expect(low.status).toBe(200);
      expect(low.body.restaurant.brandColor).toBe('#B83A22');
      await vi.waitFor(() => expect(client.callsOf('ensureClass').length).toBeGreaterThan(beforeLow));
      expect(client.callsOf('ensureClass').at(-1)!.cls.hexBackgroundColor).toBe('#1A1A1A');

      const beforeClear = client.callsOf('ensureClass').length;
      const cleared = await request(app).patch('/api/restaurant/settings').set(auth).send({ walletBackgroundColor: null });
      expect(cleared.status).toBe(200);
      expect(cleared.body.restaurant.walletBackgroundColor).toBeNull();
      await vi.waitFor(() => expect(client.callsOf('ensureClass').length).toBeGreaterThan(beforeClear));
      expect(client.callsOf('ensureClass').at(-1)!.cls.hexBackgroundColor).toBe('#B83A22');
    });

    it('rejects an invalid hex with 400 and leaves the pass on brandColor', async () => {
      await giveElenaAPass();
      const owner = await loginAs('owner@demo-bistro.local');
      const before = client.callsOf('ensureClass').length;
      const res = await request(app)
        .patch('/api/restaurant/settings')
        .set('Authorization', `Bearer ${owner}`)
        .send({ walletBackgroundColor: '#fff' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      await new Promise((r) => setTimeout(r, 50));
      expect(client.callsOf('ensureClass').length).toBe(before);
      const pub = await request(app).get('/api/public/restaurants/demo-bistro');
      expect(pub.body.restaurant.walletBackgroundColor).toBeNull();
      expect(pub.body.restaurant.brandColor).toBe('#B83A22');
    });
  });

  describe('walletHeroStyle', () => {
    it('re-patches existing passes with the B-taco hero URL when the owner sets the style', async () => {
      const { objectId } = await giveElenaAPass();
      const owner = await loginAs('owner@demo-bistro.local');
      const res = await request(app)
        .patch('/api/restaurant/settings')
        .set('Authorization', `Bearer ${owner}`)
        .send({ walletHeroStyle: 'B-taco' });
      expect(res.status).toBe(200);
      expect(res.body.restaurant.walletHeroStyle).toBe('B-taco');
      await vi.waitFor(() => expect(client.callsOf('patchObject').length).toBeGreaterThan(0));
      const patched = client.callsOf('patchObject').at(-1)!;
      expect(patched.objectId).toBe(objectId);
      expect(patched.patch.heroImage?.sourceUri.uri).toBe('https://rl.example/wallet/B-taco/stamps-5-3.png');
    });

    it('rejects an unknown style with 400 and leaves the generic hero', async () => {
      const owner = await loginAs('owner@demo-bistro.local');
      for (const value of ['trattoria', 'b-taco', 'B-Taco', 'photo', '']) {
        const res = await request(app)
          .patch('/api/restaurant/settings')
          .set('Authorization', `Bearer ${owner}`)
          .send({ walletHeroStyle: value });
        expect(res.status, value).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
      const pub = await request(app).get('/api/public/restaurants/demo-bistro');
      expect(pub.body.restaurant.walletHeroStyle).toBeNull();
    });

    it('resyncRestaurantBySlug patches every pass in mock mode, including the styled hero URL', async () => {
      const { objectId } = await giveElenaAPass();
      const token = await signup('demo-bistro', '0698888777');
      await saveLink(token);
      const secondId = client.callsOf('upsertObject').at(-1)!.obj.id;

      const owner = await loginAs('owner@demo-bistro.local');
      expect(
        (await request(app).patch('/api/restaurant/settings').set('Authorization', `Bearer ${owner}`).send({ walletHeroStyle: 'B-taco' })).status
      ).toBe(200);
      await vi.waitFor(() => expect(client.callsOf('patchObject').length).toBeGreaterThan(0));
      const before = client.callsOf('patchObject').length;

      const wallet = new WalletService(pool, runtimeWith(client, true), () => currentNow);
      const result = await wallet.resyncRestaurantBySlug('demo-bistro');
      expect(result).toMatchObject({
        slug: 'demo-bistro',
        walletHeroStyle: 'B-taco',
        passCount: 2,
        patched: 2,
        failed: 0,
      });
      const after = client.callsOf('patchObject');
      expect(after.length).toBe(before + 2);
      const heroes = after.slice(-2).map((c) => [c.objectId, c.patch.heroImage?.sourceUri.uri]);
      expect(heroes).toEqual(
        expect.arrayContaining([
          [objectId, 'https://rl.example/wallet/B-taco/stamps-5-3.png'],
          [secondId, 'https://rl.example/wallet/B-taco/stamps-5-0.png'],
        ])
      );

      await expect(wallet.resyncRestaurantBySlug('nope')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    });

    it('re-patches B-taco-photo with the strip hero at N=5 and clears it at N=3', async () => {
      const { objectId } = await giveElenaAPass();
      const owner = await loginAs('owner@demo-bistro.local');
      const auth = { Authorization: `Bearer ${owner}` };
      const strip = 'https://rl.example/wallet/B-taco-photo/stamps-5-3.png';

      const set = await request(app).patch('/api/restaurant/settings').set(auth).send({ walletHeroStyle: 'B-taco-photo' });
      expect(set.status).toBe(200);
      expect(set.body.restaurant.walletHeroStyle).toBe('B-taco-photo');
      await vi.waitFor(() => expect(client.callsOf('patchObject').length).toBeGreaterThan(0));
      expect(client.callsOf('patchObject').at(-1)!.objectId).toBe(objectId);
      expect(client.callsOf('patchObject').at(-1)!.patch.heroImage?.sourceUri.uri).toBe(strip);

      const beforeN = client.callsOf('patchObject').length;
      expect((await request(app).patch('/api/restaurant/settings').set(auth).send({ stampsRequired: 3 })).status).toBe(200);
      await vi.waitFor(() => expect(client.callsOf('patchObject').length).toBeGreaterThan(beforeN));
      expect(client.callsOf('patchObject').at(-1)!.patch.heroImage).toBeNull();
      expect(client.callsOf('patchObject').at(-1)!.patch.loyaltyPoints.balance.string).toBe('3 / 3');

      const wallet = new WalletService(pool, runtimeWith(client, true), () => currentNow);
      const result = await wallet.resyncRestaurantBySlug('demo-bistro');
      expect(result).toMatchObject({ slug: 'demo-bistro', walletHeroStyle: 'B-taco-photo', patched: 1, failed: 0 });
      expect(client.callsOf('patchObject').at(-1)!.patch.heroImage).toBeNull();
    });
  });

  describe('wallet client wiring', () => {
    it('picks the implementation from env', async () => {
      expect(loadWalletRuntime({}, 'http://localhost:5173')).toBeNull();
      expect(loadWalletRuntime({ GOOGLE_WALLET_ISSUER_ID: '123' }, 'http://localhost:5173')).toBeNull();

      const mock = loadWalletRuntime({ GOOGLE_WALLET_MODE: 'mock' }, 'http://localhost:5173/')!;
      expect(mock.mock).toBe(true);
      expect(mock.client).toBeInstanceOf(MockWalletClient);
      expect(mock.origins).toEqual(['http://localhost:5173']);

      const sa = Buffer.from(JSON.stringify({ client_email: 'sa@p.iam.gserviceaccount.com', private_key: privateKey })).toString('base64');
      const real = loadWalletRuntime(
        {
          GOOGLE_WALLET_ISSUER_ID: '3388000000012345678',
          GOOGLE_WALLET_SA_KEY_B64: sa,
          GOOGLE_WALLET_ORIGINS: 'https://a.example, https://b.example',
          PUBLIC_BASE_URL: 'https://pub.example/',
        },
        'http://localhost:5173'
      )!;
      expect(real.mock).toBe(false);
      expect(real.client).toBeInstanceOf(GoogleWalletClient);
      expect(real.origins).toEqual(['https://a.example', 'https://b.example']);
      expect(real.publicBaseUrl).toBe('https://pub.example');
      expect(real.clientEmail).toBe('sa@p.iam.gserviceaccount.com');

      resetWalletRuntimeLogState();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(loadWalletRuntime({ GOOGLE_WALLET_MODE: ' MOCK ' }, 'http://localhost:5173')!.mock).toBe(true);
      expect(loadWalletRuntime({ GOOGLE_WALLET_MODE: 'Mock' }, 'http://localhost:5173')!.mock).toBe(true);
      expect(warnSpy).not.toHaveBeenCalled();

      expect(loadWalletRuntime({ GOOGLE_WALLET_MODE: 'production' }, 'http://localhost:5173')).toBeNull();
      expect(loadWalletRuntime({ GOOGLE_WALLET_MODE: 'real' }, 'http://localhost:5173')).toBeNull();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(String(warnSpy.mock.calls[0])).toMatch(/GOOGLE_WALLET_MODE/);
      expect(String(warnSpy.mock.calls[0])).toMatch(/production/);
      warnSpy.mockRestore();

      const failing = loadWalletRuntime({ GOOGLE_WALLET_MODE: 'mock', GOOGLE_WALLET_MOCK_FAIL: '1' }, 'http://localhost:5173')!;
      expect(failing.mock).toBe(true);
      const failingClient = failing.client as MockWalletClient;
      await expect(failingClient.ensureClass({
        id: 'i.rl_x',
        issuerName: 'X',
        programName: 'Stamp Card',
        reviewStatus: 'UNDER_REVIEW',
        hexBackgroundColor: '#1A1A1A',
        programLogo: { sourceUri: { uri: 'https://x.example/wallet/logo.png' }, contentDescription: { defaultValue: { language: 'en', value: 'X logo' } } },
        textModulesData: [],
      })).resolves.toBeUndefined();
      await expect(
        failingClient.upsertObject({
          id: 'i.rl_x_a',
          classId: 'i.rl_x',
          state: 'ACTIVE',
          accountName: 'A',
          loyaltyPoints: { label: 'Stamps', balance: { string: '0 / 5' } },
          textModulesData: [],
          barcode: { type: 'QR_CODE', value: 'rlp_' + 'a'.repeat(32), alternateText: '' },
        })
      ).rejects.toThrow(/GOOGLE_WALLET_MOCK_FAIL/);
      await expect(
        failingClient.patchObject('i.rl_x_a', { loyaltyPoints: { label: 'Stamps', balance: { string: '1 / 5' } }, textModulesData: [] })
      ).rejects.toThrow(/GOOGLE_WALLET_MOCK_FAIL/);

      // ignored unless MODE=mock
      const ignored = loadWalletRuntime({ GOOGLE_WALLET_MOCK_FAIL: '1' }, 'http://localhost:5173');
      expect(ignored).toBeNull();
    });

    it('real-mode startup validation: bad key or non-https base url disables Wallet without crashing or logging secrets', () => {
      const { privateKey } = generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      });
      const goodB64 = Buffer.from(JSON.stringify({ client_email: 'sa@p.iam.gserviceaccount.com', private_key: privateKey })).toString('base64');
      const badPemB64 = Buffer.from(JSON.stringify({ client_email: 'sa@p.iam.gserviceaccount.com', private_key: 'not-a-pem-key' })).toString('base64');
      const missingFieldsB64 = Buffer.from(JSON.stringify({ type: 'service_account' })).toString('base64');

      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      expect(loadWalletRuntime({ GOOGLE_WALLET_ISSUER_ID: '1', GOOGLE_WALLET_SA_KEY_B64: 'not-json' }, 'https://ok.example')).toBeNull();
      expect(loadWalletRuntime({ GOOGLE_WALLET_ISSUER_ID: '1', GOOGLE_WALLET_SA_KEY_B64: missingFieldsB64 }, 'https://ok.example')).toBeNull();
      expect(loadWalletRuntime({ GOOGLE_WALLET_ISSUER_ID: '1', GOOGLE_WALLET_SA_KEY_B64: badPemB64 }, 'https://ok.example')).toBeNull();
      expect(loadWalletRuntime({ GOOGLE_WALLET_ISSUER_ID: '1', GOOGLE_WALLET_SA_KEY_B64: goodB64 }, 'http://localhost:5173')).toBeNull();
      expect(loadWalletRuntime({ GOOGLE_WALLET_ISSUER_ID: '1', GOOGLE_WALLET_SA_KEY_B64: goodB64, PUBLIC_BASE_URL: 'http://insecure.example' }, 'https://ok.example')).toBeNull();

      const logged = errSpy.mock.calls.flat().map(String).join('\n');
      expect(errSpy).toHaveBeenCalled();
      expect(logged).toMatch(/Google Wallet is not configured/);
      expect(logged).not.toContain(privateKey);
      expect(logged).not.toContain(goodB64);
      expect(logged).not.toContain(badPemB64);
      expect(logged).not.toContain('BEGIN');
      errSpy.mockRestore();

      const ok = loadWalletRuntime(
        { GOOGLE_WALLET_ISSUER_ID: '1', GOOGLE_WALLET_SA_KEY_B64: goodB64, PUBLIC_BASE_URL: 'https://ok.example/' },
        'http://localhost:5173'
      );
      expect(ok).not.toBeNull();
      expect(ok!.mock).toBe(false);
      expect(ok!.publicBaseUrl).toBe('https://ok.example');
    });

    it('GOOGLE_WALLET_MOCK_FAIL: stamp still returns 201 and last_sync_error is recorded', async () => {
      const failingRt = loadWalletRuntime({ GOOGLE_WALLET_MODE: 'mock', GOOGLE_WALLET_MOCK_FAIL: '1' }, 'https://rl.example')!;
      // use the test RSA key so nothing else is surprising
      const runtime = runtimeWith(failingRt.client as MockWalletClient, true);
      app = buildApp(runtime);
      const { contactId } = await giveElenaAPass();
      const staff = await loginAs('staff@demo-bistro.local');
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const add = await request(app).post(`/api/contacts/${contactId}/stamps`).set('Authorization', `Bearer ${staff}`);
      expect(add.status).toBe(201);
      expect(add.body.card.stampCount).toBe(4);
      await vi.waitFor(async () => {
        const row = await pool.query<{ last_sync_error: string | null }>(`SELECT last_sync_error FROM wallet_passes`);
        expect(row.rows[0]!.last_sync_error).toBe('GOOGLE_WALLET_MOCK_FAIL');
      });
      errSpy.mockRestore();
    });

    it('GoogleWalletClient calls the Wallet REST endpoints: insert, falls back to PATCH on 409', async () => {
      const calls: Array<{ url: string; method: string; auth: string; body: unknown }> = [];
      const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        calls.push({
          url: u,
          method: init?.method ?? 'GET',
          auth: (init?.headers as Record<string, string>).Authorization!,
          body: JSON.parse(String(init?.body)),
        });
        const conflict = u.endsWith("/loyaltyClass");
        return conflict
          ? new Response(JSON.stringify({ error: { message: 'Class already exists' } }), { status: 409 })
          : new Response('{}', { status: 200 });
      }) as unknown as typeof fetch;

      const g = new GoogleWalletClient({ getAccessToken: async () => 'tok', fetchImpl });
      await g.ensureClass({
        id: 'i.rl_demo',
        issuerName: 'Demo',
        programName: 'Demo',
        reviewStatus: 'UNDER_REVIEW',
        hexBackgroundColor: '#112233',
        textModulesData: [],
        programLogo: { sourceUri: { uri: 'https://x.example/wallet/logo.png' }, contentDescription: { defaultValue: { language: 'en', value: 'Demo logo' } } },
      });
      await g.addMessage('i.rl_demo_abc', { header: 'Your Reward Is Ready', body: 'Show your card for X.', messageType: 'TEXT_AND_NOTIFY' });
      await g.patchObject('i.rl_demo_abc', {
        loyaltyPoints: { label: 'Stamps', balance: { string: '2 / 5' } },
        textModulesData: [],
        heroImage: null,
      });
      expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
        'POST https://walletobjects.googleapis.com/walletobjects/v1/loyaltyClass',
        'PATCH https://walletobjects.googleapis.com/walletobjects/v1/loyaltyClass/i.rl_demo',
        'POST https://walletobjects.googleapis.com/walletobjects/v1/loyaltyObject/i.rl_demo_abc/addMessage',
        'PATCH https://walletobjects.googleapis.com/walletobjects/v1/loyaltyObject/i.rl_demo_abc',
      ]);
      expect(calls.every((c) => c.auth === 'Bearer tok')).toBe(true);
      expect(calls.at(-1)!.body).toMatchObject({ heroImage: null });

      const failing = new GoogleWalletClient({
        getAccessToken: async () => 'tok',
        fetchImpl: (async () => new Response(JSON.stringify({ error: { message: 'Permission denied' } }), { status: 403 })) as unknown as typeof fetch,
      });
      await expect(
        failing.patchObject('i.rl_x', { loyaltyPoints: { label: 'Stamps', balance: { string: '1 / 5' } }, textModulesData: [] })
      ).rejects.toThrow(/403.*Permission denied/);
    });
  });
});
