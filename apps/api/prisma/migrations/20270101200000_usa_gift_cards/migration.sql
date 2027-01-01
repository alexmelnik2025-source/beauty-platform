-- Owner 01.01.2027: gift cards of salons in the USA never expire, and a small rest may be given in cash.
ALTER TABLE "gift_voucher_use" ADD COLUMN "cash_out" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "till_movement"
  ADD COLUMN "voucher_use_id" UUID,
  ADD COLUMN "voucher_code" TEXT;

UPDATE "gift_voucher" v SET "valid_until" = NULL
FROM "location" l
WHERE l."id" = v."location_id" AND l."country" = 'US' AND v."valid_until" IS NOT NULL;
