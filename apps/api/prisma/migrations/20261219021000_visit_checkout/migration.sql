ALTER TABLE "appointment"
  ADD COLUMN "auto_completed_at" TIMESTAMPTZ(3),
  ADD COLUMN "reserved_bonus_grosze" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "checkout_method" TEXT,
  ADD COLUMN "checkout_discount_grosze" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "checkout_services" JSONB,
  ADD COLUMN "split_cash_grosze" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "tip_method" "payment_method",
  ADD COLUMN "tip_paid_out" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "appointment_status_end_at_idx" ON "appointment"("status", "end_at");
ALTER TABLE "loyalty_account" ADD COLUMN "reserved_grosze" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "till_movement"
  ADD COLUMN "tip_appointment_id" UUID,
  ADD COLUMN "tip_staff_id" UUID,
  ADD COLUMN "tip_staff_name" TEXT;
