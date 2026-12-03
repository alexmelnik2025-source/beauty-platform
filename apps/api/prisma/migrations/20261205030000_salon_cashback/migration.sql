BEGIN;
ALTER TABLE loyalty_program
  ADD COLUMN cashback_percent INTEGER NOT NULL DEFAULT 5 CHECK (cashback_percent BETWEEN 0 AND 50),
  ADD COLUMN validity_months INTEGER DEFAULT 12 CHECK (validity_months > 0),
  ADD COLUMN spend_percent INTEGER NOT NULL DEFAULT 30 CHECK (spend_percent BETWEEN 0 AND 100),
  ADD COLUMN minimum_balance_grosze INTEGER NOT NULL DEFAULT 2000 CHECK (minimum_balance_grosze >= 0),
  ADD COLUMN spend_services BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN spend_products BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN spend_service_ids UUID[] NOT NULL DEFAULT '{}',
  ADD COLUMN spend_product_ids UUID[] NOT NULL DEFAULT '{}';
ALTER TABLE appointment
  ADD COLUMN bonus_service_grosze INTEGER NOT NULL DEFAULT 0 CHECK (bonus_service_grosze >= 0),
  ADD COLUMN bonus_product_grosze INTEGER NOT NULL DEFAULT 0 CHECK (bonus_product_grosze >= 0);

-- Convert the ledger and its snapshots together, preserving links, dates and coupon terms.
ALTER TABLE loyalty_transaction DISABLE TRIGGER loyalty_transaction_append_only;
UPDATE loyalty_transaction SET points = points * 100, balance_after = balance_after * 100;
ALTER TABLE loyalty_transaction ENABLE TRIGGER loyalty_transaction_append_only;
UPDATE loyalty_account SET balance = balance * 100, lifetime_earned = lifetime_earned * 100;
UPDATE loyalty_coupon SET cost = cost * 100;
-- Expiry reminders already waiting to be sent must use the same units as the new ledger.
UPDATE notification_outbox
SET payload = jsonb_set(payload, '{points}', to_jsonb((payload->>'points')::numeric * 100))
WHERE type = 'loyalty_points_expiring' AND status IN ('pending', 'failed')
  AND jsonb_typeof(payload->'points') = 'number';
UPDATE loyalty_reward SET cost = cost * 100, archived_at = COALESCE(archived_at, now());
-- Translate a fixed reward for a service into the closest supported percentage at today's price.
UPDATE loyalty_earn_rule r SET points = CASE WHEN s.price_grosze > 0
  THEN LEAST(50, round(r.points * 10000.0 / s.price_grosze)) ELSE 0 END
FROM service s WHERE s.id = r.service_id;
COMMIT;
