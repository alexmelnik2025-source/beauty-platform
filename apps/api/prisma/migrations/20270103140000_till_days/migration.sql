ALTER TABLE "gift_voucher" ADD COLUMN "refund_grosze" INTEGER;
ALTER TABLE "shop_order" ADD COLUMN "pickup_payment_method" "payment_method";
ALTER TABLE "till_movement" ADD COLUMN "voucher_refund_id" UUID;
CREATE UNIQUE INDEX "till_movement_voucher_refund_id_key" ON "till_movement" ("voucher_refund_id");
CREATE INDEX "appointment_location_id_paid_at_idx" ON "appointment" ("location_id", "paid_at");
CREATE INDEX "gift_voucher_location_id_cancelled_at_idx" ON "gift_voucher" ("location_id", "cancelled_at");
