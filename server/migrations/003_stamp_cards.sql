ALTER TABLE restaurants
  ADD COLUMN IF NOT EXISTS stamps_required INTEGER NOT NULL DEFAULT 5 CHECK (stamps_required BETWEEN 3 AND 20),
  ADD COLUMN IF NOT EXISTS stamp_reward_title TEXT NOT NULL DEFAULT 'Free dessert [PH]';

CREATE TABLE IF NOT EXISTS stamp_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  card_number INTEGER NOT NULL CHECK (card_number >= 1),
  stamps_required_snapshot INTEGER NOT NULL DEFAULT 5 CHECK (stamps_required_snapshot BETWEEN 3 AND 20),
  reward_title TEXT NOT NULL DEFAULT 'Free dessert [PH]',
  reward_given_at TIMESTAMPTZ NULL,
  reward_given_by UUID NULL REFERENCES staff_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_stamp_cards_contact_number UNIQUE (contact_id, card_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_stamp_cards_active_contact
  ON stamp_cards(contact_id)
  WHERE reward_given_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_stamp_cards_restaurant_contact
  ON stamp_cards(restaurant_id, contact_id);

CREATE TABLE IF NOT EXISTS stamps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  card_id UUID NOT NULL REFERENCES stamp_cards(id) ON DELETE CASCADE,
  added_by UUID NULL REFERENCES staff_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  undone_at TIMESTAMPTZ NULL,
  undone_by UUID NULL REFERENCES staff_users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_stamps_card_active
  ON stamps(card_id, created_at DESC)
  WHERE undone_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_stamps_contact_created
  ON stamps(restaurant_id, contact_id, created_at DESC);

CREATE TABLE IF NOT EXISTS stamp_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  card_id UUID NULL REFERENCES stamp_cards(id) ON DELETE SET NULL,
  stamp_id UUID NULL REFERENCES stamps(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (action IN ('add_stamp', 'undo_stamp', 'give_reward', 'create_customer')),
  actor_staff_id UUID NULL REFERENCES staff_users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  details JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stamp_audit_logs_contact
  ON stamp_audit_logs(restaurant_id, contact_id, created_at DESC);
