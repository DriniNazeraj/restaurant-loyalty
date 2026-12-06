import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Pool } from 'pg';
import { AppError } from '../../utils/errors.js';
import { getStampCustomerState } from '../stamps.js';
import type { StampCustomerStateResponse, WalletHeroStyle } from '../../schemas.js';
import {
  buildClass,
  buildObject,
  buildPatch,
  buildRewardReadyMessage,
  PASS_TOKEN_PREFIX,
  type PassCardState,
  type PassRestaurant,
} from './passes.js';
import type { WalletRuntime } from './runtime.js';

const MOCK_SAVE_URL_BASE = 'https://mock-wallet.invalid/gp/v/save/';
const SAVE_URL_BASE = 'https://pay.google.com/gp/v/save/';

interface RestaurantRow {
  id: string;
  slug: string;
  name: string;
  brand_color: string;
  stamps_required: number;
  stamp_reward_title: string;
  wallet_hero_style: WalletHeroStyle | null;
  wallet_background_color: string | null;
}

const RESTAURANT_COLUMNS =
  'id, slug, name, brand_color, stamps_required, stamp_reward_title, wallet_hero_style, wallet_background_color';

function passRestaurant(r: RestaurantRow): PassRestaurant {
  return {
    slug: r.slug,
    name: r.name,
    brandColor: r.brand_color,
    stampsRequired: r.stamps_required,
    stampRewardTitle: r.stamp_reward_title,
    walletBackgroundColor: r.wallet_background_color,
  };
}

interface PassRow {
  contact_id: string;
  restaurant_id: string;
  pass_token: string;
  object_id: string;
  reward_notified_card_id: string | null;
}

export interface SaveLinkResult {
  saveUrl: string;
  mock: boolean;
}

function cardFromState(state: StampCustomerStateResponse, walletHeroStyle: PassCardState['walletHeroStyle']): PassCardState {
  return {
    customerName: state.contact.name,
    stampCount: state.card.stampCount,
    stampsRequired: state.card.stampsRequired,
    rewardTitle: state.card.rewardTitle,
    walletHeroStyle: walletHeroStyle ?? null,
  };
}

function safeErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.slice(0, 300);
}

export class WalletService {
  private readonly chains = new Map<string, Promise<void>>();

  constructor(
    private readonly pool: Pool,
    /** null = wallet disabled: sync is a no-op, save-link returns 503. */
    private readonly runtime: WalletRuntime | null,
    private readonly clock: () => Date
  ) {}

  get enabled(): boolean {
    return this.runtime !== null;
  }

  async createSaveLink(slug: string, deviceToken: string | null): Promise<SaveLinkResult> {
    const restRes = await this.pool.query<RestaurantRow>(
      `SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE slug = $1`,
      [slug]
    );
    const restaurant = restRes.rows[0];
    if (!restaurant) throw new AppError(404, 'NOT_FOUND', 'Restaurant not found');

    const runtime = this.runtime;
    if (!runtime) {
      throw new AppError(503, 'WALLET_NOT_CONFIGURED', 'Google Wallet is not set up on this server');
    }

    if (!deviceToken || deviceToken.length < 16 || deviceToken.length > 128) {
      throw new AppError(401, 'UNAUTHORIZED', 'Missing or invalid device token');
    }
    const tokenHash = createHash('sha256').update(deviceToken, 'utf8').digest('hex');
    const owner = await this.pool.query<{ contact_id: string }>(
      `SELECT contact_id FROM rewards WHERE device_token_hash = $1 AND restaurant_id = $2`,
      [tokenHash, restaurant.id]
    );
    const contactId = owner.rows[0]?.contact_id;
    if (!contactId) throw new AppError(401, 'UNAUTHORIZED', 'Missing or invalid device token');

    const pass = await this.ensurePassRow(runtime, restaurant, contactId);
    const state = await getStampCustomerState(this.pool, restaurant.id, contactId, this.clock());
    if (!state) throw new AppError(404, 'NOT_FOUND', 'Customer not found');

    try {
      await runtime.client.ensureClass(buildClass(runtime.issuerId, runtime.publicBaseUrl, passRestaurant(restaurant)));
      await runtime.client.upsertObject(
        buildObject(runtime.issuerId, runtime.publicBaseUrl, restaurant.slug, pass.object_id, pass.pass_token, cardFromState(state, restaurant.wallet_hero_style))
      );
      // Already-full card at first save: mark notified so a later patch (settings, etc.) does not fire "Your Reward Is Ready".
      if (state.card.rewardReady && state.card.id) {
        await this.pool.query(
          `UPDATE wallet_passes SET reward_notified_card_id = $2 WHERE contact_id = $1`,
          [contactId, state.card.id]
        );
      }
      await this.recordResult(contactId, null);
    } catch (err) {
      const message = safeErrorMessage(err);
      await this.recordResult(contactId, message);
      console.error(`Google Wallet save-link failed for pass ${pass.object_id}: ${message}`);
      throw new AppError(502, 'WALLET_UPSTREAM_ERROR', 'Could not create the wallet pass, try again in a moment');
    }

    const token = jwt.sign(
      {
        iss: runtime.clientEmail,
        aud: 'google',
        typ: 'savetowallet',
        origins: runtime.origins,
        payload: { loyaltyObjects: [{ id: pass.object_id }] },
      },
      runtime.privateKey,
      { algorithm: 'RS256' }
    );
    return { saveUrl: `${runtime.mock ? MOCK_SAVE_URL_BASE : SAVE_URL_BASE}${token}`, mock: runtime.mock };
  }

  /** Staff lookup by barcode value. Same shape as by-phone. Returns null when unknown or another restaurant's. */
  async findCustomerByPassToken(restaurantId: string, passToken: string): Promise<StampCustomerStateResponse | null> {
    const res = await this.pool.query<{ contact_id: string }>(
      `SELECT contact_id FROM wallet_passes WHERE pass_token = $1 AND restaurant_id = $2`,
      [passToken, restaurantId]
    );
    const row = res.rows[0];
    if (!row) return null;
    return getStampCustomerState(this.pool, restaurantId, row.contact_id, this.clock());
  }

  /**
   * Push the contact's current card to their pass. Call AFTER the DB transaction committed.
   * Never throws; failures land in wallet_passes.last_sync_error. Contacts without a pass: no-op.
   * Syncs for one contact run one at a time, and each reads the DB when it runs, so the last one wins.
   */
  syncContact(contactId: string): Promise<void> {
    if (!this.runtime) return Promise.resolve();
    const prev = this.chains.get(contactId) ?? Promise.resolve();
    const next = prev.then(() => this.runContactSync(contactId));
    this.chains.set(contactId, next);
    void next.finally(() => {
      if (this.chains.get(contactId) === next) this.chains.delete(contactId);
    });
    return next;
  }

  /** Best-effort: push class (name/colour) and every pass of the restaurant after a settings change. */
  async syncRestaurant(restaurantId: string): Promise<void> {
    const runtime = this.runtime;
    if (!runtime) return;
    try {
      const restRes = await this.pool.query<RestaurantRow>(
        `SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE id = $1`,
        [restaurantId]
      );
      const restaurant = restRes.rows[0];
      if (!restaurant) return;
      const passes = await this.pool.query<{ contact_id: string }>(
        `SELECT contact_id FROM wallet_passes WHERE restaurant_id = $1`,
        [restaurantId]
      );
      if (passes.rows.length === 0) return;
      await runtime.client.ensureClass(
        buildClass(runtime.issuerId, runtime.publicBaseUrl, passRestaurant(restaurant))
      );
      for (const row of passes.rows) {
        await this.syncContact(row.contact_id);
      }
    } catch (err) {
      console.error(`Google Wallet restaurant sync failed: ${safeErrorMessage(err)}`);
    }
  }

  /**
   * Re-push the class and every pass for a restaurant (CLI: `npm run wallet:resync -- <slug>`).
   * Waits for each pass. Works in mock mode. Throws if Wallet is off or the slug is unknown.
   */
  async resyncRestaurantBySlug(slug: string): Promise<{
    slug: string;
    name: string;
    walletHeroStyle: string | null;
    passCount: number;
    patched: number;
    failed: number;
  }> {
    if (!this.runtime) {
      throw new AppError(503, 'WALLET_NOT_CONFIGURED', 'Google Wallet is not set up on this server');
    }
    const restRes = await this.pool.query<RestaurantRow>(
      `SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE slug = $1`,
      [slug]
    );
    const restaurant = restRes.rows[0];
    if (!restaurant) throw new AppError(404, 'NOT_FOUND', `Restaurant not found: ${slug}`);

    await this.runtime.client.ensureClass(
      buildClass(this.runtime.issuerId, this.runtime.publicBaseUrl, passRestaurant(restaurant))
    );

    const passes = await this.pool.query<{ contact_id: string }>(
      `SELECT contact_id FROM wallet_passes WHERE restaurant_id = $1`,
      [restaurant.id]
    );
    let patched = 0;
    let failed = 0;
    for (const row of passes.rows) {
      await this.syncContact(row.contact_id);
      const errRes = await this.pool.query<{ last_sync_error: string | null }>(
        `SELECT last_sync_error FROM wallet_passes WHERE contact_id = $1`,
        [row.contact_id]
      );
      if (errRes.rows[0]?.last_sync_error) failed += 1;
      else patched += 1;
    }
    return {
      slug: restaurant.slug,
      name: restaurant.name,
      walletHeroStyle: restaurant.wallet_hero_style,
      passCount: passes.rows.length,
      patched,
      failed,
    };
  }

  private async runContactSync(contactId: string): Promise<void> {
    const runtime = this.runtime;
    if (!runtime) return;
    try {
      const passRes = await this.pool.query<PassRow>(
        `SELECT contact_id, restaurant_id, pass_token, object_id, reward_notified_card_id FROM wallet_passes WHERE contact_id = $1`,
        [contactId]
      );
      const pass = passRes.rows[0];
      if (!pass) return;
      try {
        const restRes = await this.pool.query<Pick<RestaurantRow, 'wallet_hero_style'>>(
          `SELECT wallet_hero_style FROM restaurants WHERE id = $1`,
          [pass.restaurant_id]
        );
        const style = restRes.rows[0]?.wallet_hero_style ?? null;
        const state = await getStampCustomerState(this.pool, pass.restaurant_id, contactId, this.clock());
        if (!state) return;
        await runtime.client.patchObject(pass.object_id, buildPatch(runtime.publicBaseUrl, cardFromState(state, style)));
        const { card } = state;
        if (card.rewardReady && card.id && card.id !== pass.reward_notified_card_id) {
          // one notification per card, on the stamp that fills it
          await runtime.client.addMessage(pass.object_id, buildRewardReadyMessage(card.rewardTitle));
          await this.pool.query(`UPDATE wallet_passes SET reward_notified_card_id = $2 WHERE contact_id = $1`, [
            contactId,
            card.id,
          ]);
        }
        await this.recordResult(contactId, null);
      } catch (err) {
        const message = safeErrorMessage(err);
        console.error(`Google Wallet sync failed for pass ${pass.object_id}: ${message}`);
        await this.recordResult(contactId, message);
      }
    } catch (err) {
      console.error(`Google Wallet sync bookkeeping failed: ${safeErrorMessage(err)}`);
    }
  }

  private async recordResult(contactId: string, error: string | null): Promise<void> {
    await this.pool.query(
      `UPDATE wallet_passes
       SET last_sync_error = $2,
           last_synced_at = CASE WHEN $2::text IS NULL THEN $3::timestamptz ELSE last_synced_at END
       WHERE contact_id = $1`,
      [contactId, error, this.clock()]
    );
  }

  private async ensurePassRow(runtime: WalletRuntime, restaurant: RestaurantRow, contactId: string): Promise<PassRow> {
    const token = `${PASS_TOKEN_PREFIX}${randomBytes(24).toString('base64url')}`;
    const objectId = `${runtime.issuerId}.rl_${restaurant.slug}_${randomBytes(12).toString('hex')}`;
    await this.pool.query(
      `INSERT INTO wallet_passes (restaurant_id, contact_id, pass_token, object_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (contact_id) DO NOTHING`,
      [restaurant.id, contactId, token, objectId]
    );
    const res = await this.pool.query<PassRow>(
      `SELECT contact_id, restaurant_id, pass_token, object_id, reward_notified_card_id FROM wallet_passes WHERE contact_id = $1`,
      [contactId]
    );
    const row = res.rows[0]!;
    if (!row.object_id.startsWith(`${runtime.issuerId}.`)) {
      // issuer changed (e.g. mock -> real): re-issue the object id under the new issuer
      await this.pool.query(`UPDATE wallet_passes SET object_id = $2 WHERE contact_id = $1`, [contactId, objectId]);
      row.object_id = objectId;
    }
    return row;
  }
}
