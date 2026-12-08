-- Optional Google Wallet pass background. null = use brand_color (the site colour is unchanged).
ALTER TABLE restaurants
  ADD COLUMN IF NOT EXISTS wallet_background_color TEXT NULL;
