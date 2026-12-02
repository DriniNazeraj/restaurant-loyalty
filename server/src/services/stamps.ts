import type { Pool, PoolClient } from 'pg';
import type {
  GiveStampRewardResponse,
  LastStampInfo,
  StaffRole,
  StampAuditAction,
  StampCustomerStateResponse,
  StampHistoryResponse,
} from '../schemas.js';
import { AppError } from '../utils/errors.js';
import { mapRewardSummary, toIso, type RewardRow } from './mappers.js';

type Queryable = Pool | PoolClient;

const COOLDOWN_WINDOW_MS = 60_000; // per-contact stamp cooldown
const STAFF_UNDO_WINDOW_MS = 60_000;

interface ContactBasicRow {
  id: string;
  name: string;
  phone_e164: string;
}

interface RestaurantStampSettingsRow {
  stamps_required: number;
  stamp_reward_title: string;
}

interface ActiveCardRow {
  id: string;
  card_number: number;
  stamps_required_snapshot: number;
  reward_title: string;
}

interface LatestStampRow {
  id: string;
  added_by: string | null;
  added_by_name: string | null;
  created_at: Date;
}

function buildLastStampInfo(row: LatestStampRow | undefined, now: Date): LastStampInfo | null {
  if (!row) return null;
  const elapsedMs = Math.max(0, now.getTime() - new Date(row.created_at).getTime());
  const withinCooldown = elapsedMs < COOLDOWN_WINDOW_MS;
  return {
    id: row.id,
    addedAt: toIso(row.created_at),
    addedById: row.added_by,
    addedByName: row.added_by_name,
    withinCooldown,
    cooldownSecondsRemaining: withinCooldown ? Math.max(1, Math.ceil((COOLDOWN_WINDOW_MS - elapsedMs) / 1000)) : 0,
  };
}

/** ISO time the next stamp is allowed, or null when no cooldown is active. */
function computeNextStampAvailableAt(row: LatestStampRow | undefined, now: Date): string | null {
  if (!row) return null;
  const availableAtMs = new Date(row.created_at).getTime() + COOLDOWN_WINDOW_MS;
  return availableAtMs > now.getTime() ? new Date(availableAtMs).toISOString() : null;
}

export async function getStampCustomerState(
  db: Queryable,
  restaurantId: string,
  contactId: string,
  now: Date
): Promise<StampCustomerStateResponse | null> {
  const contactRes = await db.query<ContactBasicRow>(
    `SELECT id, name, phone_e164
     FROM contacts
     WHERE id = $1 AND restaurant_id = $2`,
    [contactId, restaurantId]
  );
  const contact = contactRes.rows[0];
  if (!contact) return null;

  const restRes = await db.query<RestaurantStampSettingsRow>(
    `SELECT stamps_required, stamp_reward_title
     FROM restaurants
     WHERE id = $1`,
    [restaurantId]
  );
  const settings = restRes.rows[0]!;

  const cardsRes = await db.query<
    ActiveCardRow & { reward_given_at: Date | null }
  >(
    `SELECT id, card_number, stamps_required_snapshot, reward_title, reward_given_at
     FROM stamp_cards
     WHERE contact_id = $1 AND restaurant_id = $2
     ORDER BY card_number ASC`,
    [contactId, restaurantId]
  );

  const completedCardsCount = cardsRes.rows.filter((c) => c.reward_given_at !== null).length;
  const activeCard = cardsRes.rows.find((c) => c.reward_given_at === null) ?? null;
  const nextCardNumber = activeCard
    ? activeCard.card_number
    : completedCardsCount + 1;

  let stampCount = 0;
  let lastStamp: LastStampInfo | null = null;
  let nextStampAvailableAt: string | null = null;

  if (activeCard) {
    const countRes = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM stamps
       WHERE card_id = $1 AND undone_at IS NULL`,
      [activeCard.id]
    );
    stampCount = Number(countRes.rows[0]?.cnt ?? 0);

    const latestRes = await db.query<LatestStampRow>(
      `SELECT s.id, s.added_by, u.name AS added_by_name, s.created_at
       FROM stamps s
       LEFT JOIN staff_users u ON u.id = s.added_by
       WHERE s.card_id = $1 AND s.undone_at IS NULL
       ORDER BY s.created_at DESC
       LIMIT 1`,
      [activeCard.id]
    );
    lastStamp = buildLastStampInfo(latestRes.rows[0], now);
    nextStampAvailableAt = computeNextStampAvailableAt(latestRes.rows[0], now);
  }

  const rewardRes = await db.query<RewardRow>(
    `SELECT id, code, title, expires_at, redeemed_at, created_at
     FROM rewards
     WHERE contact_id = $1 AND restaurant_id = $2`,
    [contactId, restaurantId]
  );
  const welcomeReward = rewardRes.rows[0] ? mapRewardSummary(rewardRes.rows[0], now) : null;

  const stampsRequired = settings.stamps_required;
  return {
    contact: {
      id: contact.id,
      name: contact.name,
      phoneE164: contact.phone_e164,
    },
    card: {
      id: activeCard?.id ?? null,
      cardNumber: nextCardNumber,
      stampCount,
      stampsRequired,
      stampsNeeded: stampsRequired,
      rewardTitle: settings.stamp_reward_title,
      rewardReady: stampCount >= stampsRequired,
      completedCardsCount,
    },
    lastStamp,
    nextStampAvailableAt,
    welcomeReward,
  };
}

export async function findStampCustomerByPhone(
  pool: Pool,
  restaurantId: string,
  phoneE164: string,
  now: Date
): Promise<StampCustomerStateResponse | null> {
  const res = await pool.query<{ id: string }>(
    `SELECT id FROM contacts WHERE restaurant_id = $1 AND phone_e164 = $2`,
    [restaurantId, phoneE164]
  );
  const row = res.rows[0];
  if (!row) return null;
  return getStampCustomerState(pool, restaurantId, row.id, now);
}

export async function createStaffContact(
  pool: Pool,
  opts: {
    restaurantId: string;
    name: string;
    phoneE164: string;
    addStamp: boolean;
    staffId: string;
    staffName: string;
    now: Date;
  }
): Promise<StampCustomerStateResponse> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existing = await client.query<{ id: string }>(
      `SELECT id FROM contacts WHERE restaurant_id = $1 AND phone_e164 = $2`,
      [opts.restaurantId, opts.phoneE164]
    );
    if (existing.rows[0]) {
      throw new AppError(409, 'CONTACT_EXISTS', 'A customer with this phone already exists', {
        contactId: existing.rows[0].id,
      });
    }

    let contactId: string;
    try {
      const insertContact = await client.query<{ id: string }>(
        `INSERT INTO contacts (
           restaurant_id, name, phone_e164, email,
           marketing_consent, consented_at, consent_text, created_at, updated_at
         ) VALUES ($1, $2, $3, NULL, false, NULL, NULL, $4, $4)
         RETURNING id`,
        [opts.restaurantId, opts.name, opts.phoneE164, opts.now]
      );
      contactId = insertContact.rows[0]!.id;
    } catch (err: unknown) {
      if (isPgUniqueViolation(err)) {
        throw new AppError(409, 'CONTACT_EXISTS', 'A customer with this phone already exists');
      }
      throw err;
    }

    await client.query(
      `INSERT INTO stamp_audit_logs (
         restaurant_id, contact_id, action, actor_staff_id, actor_name, details, created_at
       ) VALUES ($1, $2, 'create_customer', $3, $4, $5, $6)`,
      [
        opts.restaurantId,
        contactId,
        opts.staffId,
        opts.staffName,
        JSON.stringify({ phoneE164: opts.phoneE164, addStamp: opts.addStamp }),
        opts.now,
      ]
    );

    if (opts.addStamp) {
      const settingsRes = await client.query<RestaurantStampSettingsRow>(
        `SELECT stamps_required, stamp_reward_title FROM restaurants WHERE id = $1`,
        [opts.restaurantId]
      );
      const settings = settingsRes.rows[0]!;

      const cardRes = await client.query<{ id: string }>(
        `INSERT INTO stamp_cards (
           restaurant_id, contact_id, card_number, stamps_required_snapshot, reward_title, created_at
         ) VALUES ($1, $2, 1, $3, $4, $5)
         RETURNING id`,
        [
          opts.restaurantId,
          contactId,
          settings.stamps_required,
          settings.stamp_reward_title,
          opts.now,
        ]
      );
      const cardId = cardRes.rows[0]!.id;

      const stampRes = await client.query<{ id: string }>(
        `INSERT INTO stamps (restaurant_id, contact_id, card_id, added_by, created_at)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [opts.restaurantId, contactId, cardId, opts.staffId, opts.now]
      );

      await client.query(
        `INSERT INTO stamp_audit_logs (
           restaurant_id, contact_id, card_id, stamp_id, action, actor_staff_id, actor_name, created_at
         ) VALUES ($1, $2, $3, $4, 'add_stamp', $5, $6, $7)`,
        [opts.restaurantId, contactId, cardId, stampRes.rows[0]!.id, opts.staffId, opts.staffName, opts.now]
      );
    }

    const state = await getStampCustomerState(client, opts.restaurantId, contactId, opts.now);
    await client.query('COMMIT');
    return state!;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function addStampToContact(
  pool: Pool,
  opts: {
    restaurantId: string;
    contactId: string;
    staffId: string;
    staffName: string;
    now: Date;
  }
): Promise<StampCustomerStateResponse> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const contactRes = await client.query<ContactBasicRow>(
      `SELECT id, name, phone_e164
       FROM contacts
       WHERE id = $1 AND restaurant_id = $2
       FOR UPDATE`,
      [opts.contactId, opts.restaurantId]
    );
    if (!contactRes.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Customer not found');
    }

    const settingsRes = await client.query<RestaurantStampSettingsRow>(
      `SELECT stamps_required, stamp_reward_title FROM restaurants WHERE id = $1`,
      [opts.restaurantId]
    );
    const settings = settingsRes.rows[0]!;

    let cardRes = await client.query<ActiveCardRow>(
      `SELECT id, card_number, stamps_required_snapshot, reward_title
       FROM stamp_cards
       WHERE contact_id = $1 AND restaurant_id = $2 AND reward_given_at IS NULL
       FOR UPDATE`,
      [opts.contactId, opts.restaurantId]
    );

    if (!cardRes.rows[0]) {
      const maxRes = await client.query<{ max_num: string | null }>(
        `SELECT MAX(card_number)::text AS max_num FROM stamp_cards WHERE contact_id = $1`,
        [opts.contactId]
      );
      const nextNum = Number(maxRes.rows[0]?.max_num ?? 0) + 1;
      await client.query(
        `INSERT INTO stamp_cards (
           restaurant_id, contact_id, card_number, stamps_required_snapshot, reward_title, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT DO NOTHING`,
        [
          opts.restaurantId,
          opts.contactId,
          nextNum,
          settings.stamps_required,
          settings.stamp_reward_title,
          opts.now,
        ]
      );
      cardRes = await client.query<ActiveCardRow>(
        `SELECT id, card_number, stamps_required_snapshot, reward_title
         FROM stamp_cards
         WHERE contact_id = $1 AND restaurant_id = $2 AND reward_given_at IS NULL
         FOR UPDATE`,
        [opts.contactId, opts.restaurantId]
      );
    }

    const activeCard = cardRes.rows[0]!;

    const countRes = await client.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM stamps
       WHERE card_id = $1 AND undone_at IS NULL`,
      [activeCard.id]
    );
    const stampCount = Number(countRes.rows[0]?.cnt ?? 0);

    if (stampCount >= settings.stamps_required) {
      throw new AppError(
        409,
        'CARD_FULL',
        'Stamp card is already full. Give the reward to start a new card.'
      );
    }

    const latestRes = await client.query<LatestStampRow>(
      `SELECT s.id, s.added_by, u.name AS added_by_name, s.created_at
       FROM stamps s
       LEFT JOIN staff_users u ON u.id = s.added_by
       WHERE s.card_id = $1 AND s.undone_at IS NULL
       ORDER BY s.created_at DESC
       LIMIT 1`,
      [activeCard.id]
    );
    const latest = latestRes.rows[0];
    if (latest) {
      // Contact row is locked FOR UPDATE above, so concurrent taps serialize here:
      // the second one sees the first one's committed stamp and gets 409.
      const elapsedMs = Math.max(0, opts.now.getTime() - new Date(latest.created_at).getTime());
      if (elapsedMs < COOLDOWN_WINDOW_MS) {
        throw new AppError(409, 'RECENT_STAMP', 'Stamp just added — wait before adding another.', {
          retryAfterSeconds: Math.max(1, Math.ceil((COOLDOWN_WINDOW_MS - elapsedMs) / 1000)),
          lastStampAt: toIso(latest.created_at),
          lastStampBy: latest.added_by_name,
        });
      }
    }

    const insertedStamp = await client.query<{ id: string }>(
      `INSERT INTO stamps (restaurant_id, contact_id, card_id, added_by, created_at)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [opts.restaurantId, opts.contactId, activeCard.id, opts.staffId, opts.now]
    );

    await client.query(
      `INSERT INTO stamp_audit_logs (
         restaurant_id, contact_id, card_id, stamp_id, action, actor_staff_id, actor_name, details, created_at
       ) VALUES ($1, $2, $3, $4, 'add_stamp', $5, $6, $7, $8)`,
      [
        opts.restaurantId,
        opts.contactId,
        activeCard.id,
        insertedStamp.rows[0]!.id,
        opts.staffId,
        opts.staffName,
        JSON.stringify({ cardNumber: activeCard.card_number }),
        opts.now,
      ]
    );

    const state = await getStampCustomerState(client, opts.restaurantId, opts.contactId, opts.now);
    await client.query('COMMIT');
    return state!;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function undoLastStamp(
  pool: Pool,
  opts: {
    restaurantId: string;
    contactId: string;
    actorStaffId: string;
    actorName: string;
    actorRole: StaffRole;
    now: Date;
  }
): Promise<StampCustomerStateResponse> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const contactRes = await client.query<ContactBasicRow>(
      `SELECT id, name, phone_e164
       FROM contacts
       WHERE id = $1 AND restaurant_id = $2
       FOR UPDATE`,
      [opts.contactId, opts.restaurantId]
    );
    if (!contactRes.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Customer not found');
    }

    const cardRes = await client.query<ActiveCardRow>(
      `SELECT id, card_number, stamps_required_snapshot, reward_title
       FROM stamp_cards
       WHERE contact_id = $1 AND restaurant_id = $2 AND reward_given_at IS NULL
       FOR UPDATE`,
      [opts.contactId, opts.restaurantId]
    );
    const activeCard = cardRes.rows[0];
    if (!activeCard) {
      throw new AppError(409, 'NO_STAMP_TO_UNDO', 'No stamp to undo on the current card');
    }

    const latestRes = await client.query<LatestStampRow>(
      `SELECT s.id, s.added_by, u.name AS added_by_name, s.created_at
       FROM stamps s
       LEFT JOIN staff_users u ON u.id = s.added_by
       WHERE s.card_id = $1 AND s.undone_at IS NULL
       ORDER BY s.created_at DESC
       LIMIT 1`,
      [activeCard.id]
    );
    const latest = latestRes.rows[0];
    if (!latest) {
      throw new AppError(409, 'NO_STAMP_TO_UNDO', 'No stamp to undo on the current card');
    }

    if (opts.actorRole === 'staff') {
      if (latest.added_by !== opts.actorStaffId) {
        throw new AppError(403, 'FORBIDDEN', 'Staff can only undo their own last stamp');
      }
      const elapsedMs = opts.now.getTime() - new Date(latest.created_at).getTime();
      if (elapsedMs > STAFF_UNDO_WINDOW_MS) {
        throw new AppError(403, 'FORBIDDEN', 'Undo window expired (60s limit for staff)');
      }
    }

    await client.query(
      `UPDATE stamps
       SET undone_at = $2,
           undone_by = $3
       WHERE id = $1 AND undone_at IS NULL`,
      [latest.id, opts.now, opts.actorStaffId]
    );

    await client.query(
      `INSERT INTO stamp_audit_logs (
         restaurant_id, contact_id, card_id, stamp_id, action, actor_staff_id, actor_name, details, created_at
       ) VALUES ($1, $2, $3, $4, 'undo_stamp', $5, $6, $7, $8)`,
      [
        opts.restaurantId,
        opts.contactId,
        activeCard.id,
        latest.id,
        opts.actorStaffId,
        opts.actorName,
        JSON.stringify({ originalAddedBy: latest.added_by_name }),
        opts.now,
      ]
    );

    const state = await getStampCustomerState(client, opts.restaurantId, opts.contactId, opts.now);
    await client.query('COMMIT');
    return state!;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function giveCardReward(
  pool: Pool,
  opts: {
    restaurantId: string;
    contactId: string;
    staffId: string;
    staffName: string;
    now: Date;
  }
): Promise<GiveStampRewardResponse> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const contactRes = await client.query<ContactBasicRow>(
      `SELECT id, name, phone_e164
       FROM contacts
       WHERE id = $1 AND restaurant_id = $2
       FOR UPDATE`,
      [opts.contactId, opts.restaurantId]
    );
    if (!contactRes.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Customer not found');
    }

    const settingsRes = await client.query<RestaurantStampSettingsRow>(
      `SELECT stamps_required, stamp_reward_title FROM restaurants WHERE id = $1`,
      [opts.restaurantId]
    );
    const settings = settingsRes.rows[0]!;

    const cardRes = await client.query<ActiveCardRow>(
      `SELECT id, card_number, stamps_required_snapshot, reward_title
       FROM stamp_cards
       WHERE contact_id = $1 AND restaurant_id = $2 AND reward_given_at IS NULL
       FOR UPDATE`,
      [opts.contactId, opts.restaurantId]
    );
    const activeCard = cardRes.rows[0];
    if (!activeCard) {
      throw new AppError(409, 'CARD_NOT_FULL', 'Stamp card is not full yet');
    }

    const countRes = await client.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM stamps
       WHERE card_id = $1 AND undone_at IS NULL`,
      [activeCard.id]
    );
    const stampCount = Number(countRes.rows[0]?.cnt ?? 0);
    if (stampCount < settings.stamps_required) {
      throw new AppError(409, 'CARD_NOT_FULL', 'Stamp card is not full yet', {
        stampCount,
        stampsRequired: settings.stamps_required,
      });
    }

    const updatedCard = await client.query<{ id: string }>(
      `UPDATE stamp_cards
       SET reward_given_at = $2,
           reward_given_by = $3,
           reward_title = $4,
           stamps_required_snapshot = $5
       WHERE id = $1 AND reward_given_at IS NULL
       RETURNING id`,
      [
        activeCard.id,
        opts.now,
        opts.staffId,
        settings.stamp_reward_title,
        settings.stamps_required,
      ]
    );
    if (!updatedCard.rows[0]) {
      throw new AppError(409, 'CARD_NOT_FULL', 'Reward already given for this card');
    }

    await client.query(
      `INSERT INTO stamp_cards (
         restaurant_id, contact_id, card_number, stamps_required_snapshot, reward_title, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        opts.restaurantId,
        opts.contactId,
        activeCard.card_number + 1,
        settings.stamps_required,
        settings.stamp_reward_title,
        opts.now,
      ]
    );

    await client.query(
      `INSERT INTO stamp_audit_logs (
         restaurant_id, contact_id, card_id, action, actor_staff_id, actor_name, details, created_at
       ) VALUES ($1, $2, $3, 'give_reward', $4, $5, $6, $7)`,
      [
        opts.restaurantId,
        opts.contactId,
        activeCard.id,
        opts.staffId,
        opts.staffName,
        JSON.stringify({
          cardNumber: activeCard.card_number,
          rewardTitle: settings.stamp_reward_title,
          stampCount,
        }),
        opts.now,
      ]
    );

    const state = await getStampCustomerState(client, opts.restaurantId, opts.contactId, opts.now);
    await client.query('COMMIT');
    return {
      ...state!,
      givenReward: {
        cardId: activeCard.id,
        cardNumber: activeCard.card_number,
        rewardTitle: settings.stamp_reward_title,
        givenAt: toIso(opts.now),
        givenByName: opts.staffName,
      },
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function getContactStampHistory(
  pool: Pool,
  restaurantId: string,
  contactId: string
): Promise<StampHistoryResponse | null> {
  const contactRes = await pool.query<ContactBasicRow>(
    `SELECT id, name, phone_e164
     FROM contacts
     WHERE id = $1 AND restaurant_id = $2`,
    [contactId, restaurantId]
  );
  const contact = contactRes.rows[0];
  if (!contact) return null;

  const logsRes = await pool.query<{
    id: string;
    action: StampAuditAction;
    actor_name: string;
    card_id: string | null;
    stamp_id: string | null;
    details: Record<string, unknown> | null;
    created_at: Date;
  }>(
    `SELECT id, action, actor_name, card_id, stamp_id, details, created_at
     FROM stamp_audit_logs
     WHERE restaurant_id = $1 AND contact_id = $2
     ORDER BY created_at DESC
     LIMIT 50`,
    [restaurantId, contactId]
  );

  return {
    contact: {
      id: contact.id,
      name: contact.name,
      phoneE164: contact.phone_e164,
    },
    entries: logsRes.rows.map((row) => ({
      id: row.id,
      action: row.action,
      actorName: row.actor_name,
      cardId: row.card_id,
      stampId: row.stamp_id,
      details: row.details,
      createdAt: toIso(row.created_at),
    })),
  };
}

function isPgUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: string }).code === '23505';
}
