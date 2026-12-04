ALTER TABLE "location"
  ADD COLUMN "birthday_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "birthday_discount_percent" INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN "birthday_validity_days" INTEGER NOT NULL DEFAULT 30,
  ADD COLUMN "winback_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "winback_days" INTEGER NOT NULL DEFAULT 60,
  ADD COLUMN "winback_text" TEXT;

-- Gift coupons have no catalogue purchase or debit to reverse.
ALTER TABLE loyalty_coupon
  ALTER COLUMN reward_id DROP NOT NULL,
  ALTER COLUMN redeem_transaction_id DROP NOT NULL,
  ADD CONSTRAINT loyalty_coupon_source CHECK (
    (reward_id IS NOT NULL AND redeem_transaction_id IS NOT NULL) OR
    (reward_id IS NULL AND redeem_transaction_id IS NULL AND cost = 0)
  );
