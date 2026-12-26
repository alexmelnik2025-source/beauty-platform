-- Promo codes: "only for the first visit", "once per client" and a total number of uses.
-- Codes saved before this keep working as they did: once per client, no other limit.
ALTER TABLE "promo_code" ADD COLUMN     "first_visit_only" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "max_uses" INTEGER,
ADD COLUMN     "once_per_client" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "promo_code" ADD CONSTRAINT "promo_code_max_uses" CHECK ("max_uses" >= 1);

-- "Once per client" is now a choice of the salon, so the database can no longer forbid a second
-- use outright. Every use takes the row lock of its code (see visit-promo.ts), which keeps the
-- per-client rule and the total limit exact under simultaneous bookings.
DROP INDEX "appointment_promo_customer_key";

CREATE INDEX "appointment_promo_code_id_idx" ON "appointment" ("promo_code_id")
  WHERE "promo_code_id" IS NOT NULL;
