import { Router } from 'express';
import type { RateLimiters } from '../middleware/rateLimit.js';
import type { WalletSaveLinkResponse } from '../schemas.js';
import type { WalletService } from '../services/wallet/service.js';

/** Public (customer) wallet routes, mounted under /api/public. Auth: deviceToken from QR signup as Bearer. */
export function createWalletPublicRouter(wallet: WalletService, limiters: RateLimiters): Router {
  const router = Router();

  router.post('/restaurants/:slug/wallet/google', limiters.walletSaveLink, async (req, res, next) => {
    try {
      const header = req.headers.authorization ?? '';
      const match = /^Bearer\s+(\S+)$/i.exec(header);
      const result = await wallet.createSaveLink(String(req.params.slug), match?.[1] ?? null);
      const body: WalletSaveLinkResponse = result;
      res.json(body);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
