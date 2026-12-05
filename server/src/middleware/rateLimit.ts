import rateLimit from 'express-rate-limit';
import type { Request, RequestHandler } from 'express';

function makeLimiter(
  windowMs: number,
  max: number,
  message: string,
  keyGenerator?: (req: Request) => string
): RequestHandler {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator,
    handler: (_req, res) => {
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message,
        },
      });
    },
  });
}

export interface RateLimiters {
  publicSignup: RequestHandler;
  publicRewardStatus: RequestHandler;
  login: RequestHandler;
  rewardLookup: RequestHandler;
  rewardRedeem: RequestHandler;
  contactPhoneLookup: RequestHandler;
  contactPassLookup: RequestHandler;
  walletSaveLink: RequestHandler;
  stampMutate: RequestHandler;
}

export function createRateLimiters(disabled = false): RateLimiters {
  if (disabled) {
    const pass: RequestHandler = (_req, _res, next) => next();
    return {
      publicSignup: pass,
      publicRewardStatus: pass,
      login: pass,
      rewardLookup: pass,
      rewardRedeem: pass,
      contactPhoneLookup: pass,
      contactPassLookup: pass,
      walletSaveLink: pass,
      stampMutate: pass,
    };
  }

  const perIpAndStaff = (req: Request) => `${req.ip ?? 'unknown'}:${req.auth?.sub ?? 'anon'}`;

  return {
    publicSignup: makeLimiter(60_000, 15, 'Too many tries, wait a minute and try again.'),
    publicRewardStatus: makeLimiter(60_000, 120, 'Too many status checks, wait a moment.'),
    login: makeLimiter(15 * 60_000, 20, 'Too many login attempts. Try again in a few minutes.'),
    rewardLookup: makeLimiter(60_000, 120, 'Too many code lookups, wait a moment.'),
    rewardRedeem: makeLimiter(60_000, 60, 'Too many redeem attempts, wait a moment.'),
    contactPhoneLookup: makeLimiter(
      60_000,
      30,
      'Too many searches, wait a minute.',
      perIpAndStaff
    ),
    contactPassLookup: makeLimiter(
      60_000,
      30,
      'Too many searches, wait a minute.',
      perIpAndStaff
    ),
    walletSaveLink: makeLimiter(60_000, 15, 'Too many tries, wait a minute and try again.'),
    stampMutate: makeLimiter(
      60_000,
      60,
      'Too many stamp actions, wait a moment.',
      perIpAndStaff
    ),
  };
}
