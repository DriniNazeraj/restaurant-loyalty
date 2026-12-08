import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import {
  UpdateRestaurantSettingsRequestSchema,
  type UpdateRestaurantSettingsResponse,
} from '../schemas.js';
import { requireOwnerRole } from '../middleware/auth.js';
import type { WalletService } from '../services/wallet/service.js';
import { AppError, formatZodDetails } from '../utils/errors.js';
import { mapStaffRestaurant, type RestaurantRow } from '../services/mappers.js';

export function createRestaurantRouter(pool: Pool, requireStaffAuth: RequestHandler, wallet: WalletService): Router {
  const router = Router();
  router.use(requireStaffAuth);

  router.patch('/settings', requireOwnerRole, async (req, res, next) => {
    try {
      const parsed = UpdateRestaurantSettingsRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid settings update', formatZodDetails(parsed.error));
      }

      const d = parsed.data;
      const sets: string[] = [];
      const params: unknown[] = [req.auth!.restaurantId];

      const addSet = (col: string, val: unknown) => {
        params.push(val);
        sets.push(`${col} = $${params.length}`);
      };

      if (d.name !== undefined) addSet('name', d.name);
      if (d.tagline !== undefined) addSet('tagline', d.tagline);
      if (d.rewardTitle !== undefined) addSet('reward_title', d.rewardTitle);
      if (d.rewardDescription !== undefined) addSet('reward_description', d.rewardDescription);
      if (d.brandColor !== undefined) addSet('brand_color', d.brandColor);
      if (d.consentText !== undefined) addSet('consent_text', d.consentText);
      if (d.offerActive !== undefined) addSet('offer_active', d.offerActive);
      if (d.rewardExpiryDays !== undefined) addSet('reward_expiry_days', d.rewardExpiryDays);
      if (d.stampsRequired !== undefined) addSet('stamps_required', d.stampsRequired);
      if (d.stampRewardTitle !== undefined) addSet('stamp_reward_title', d.stampRewardTitle);
      if (d.walletHeroStyle !== undefined) addSet('wallet_hero_style', d.walletHeroStyle);
      if (d.walletBackgroundColor !== undefined) addSet('wallet_background_color', d.walletBackgroundColor);

      const result = await pool.query<RestaurantRow>(
        `UPDATE restaurants
         SET ${sets.join(', ')}
         WHERE id = $1
         RETURNING id, slug, name, tagline, reward_title, reward_description, brand_color,
                   consent_text, timezone, reward_expiry_days, offer_active, stamps_required, stamp_reward_title, wallet_hero_style, wallet_background_color`,
        params
      );

      const row = result.rows[0];
      if (!row) {
        throw new AppError(404, 'NOT_FOUND', 'Restaurant not found');
      }

      const walletRelevant =
        d.name !== undefined ||
        d.brandColor !== undefined ||
        d.stampsRequired !== undefined ||
        d.stampRewardTitle !== undefined ||
        d.walletHeroStyle !== undefined ||
        d.walletBackgroundColor !== undefined;
      if (walletRelevant) void wallet.syncRestaurant(row.id); // best-effort, after the update committed

      const body: UpdateRestaurantSettingsResponse = {
        restaurant: mapStaffRestaurant(row),
      };
      res.json(body);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
