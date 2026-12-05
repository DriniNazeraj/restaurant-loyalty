-- Google Wallet loyalty passes: one per contact. No phone/email in any id or token.
CREATE TABLE IF NOT EXISTS wallet_passes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL UNIQUE REFERENCES contacts(id) ON DELETE CASCADE,
  pass_token TEXT NOT NULL UNIQUE,
  object_id TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_synced_at TIMESTAMPTZ NULL,
  last_sync_error TEXT NULL,
  reward_notified_card_id UUID NULL
);

CREATE INDEX IF NOT EXISTS idx_wallet_passes_restaurant
  ON wallet_passes(restaurant_id);
