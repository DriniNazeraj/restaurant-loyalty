-- Per-restaurant Google Wallet stamp hero art. null = generic /wallet/stamps-5-{n}.png
ALTER TABLE restaurants
  ADD COLUMN IF NOT EXISTS wallet_hero_style TEXT NULL
  CONSTRAINT restaurants_wallet_hero_style_known
    CHECK (wallet_hero_style IS NULL OR wallet_hero_style IN ('B-taco'));
