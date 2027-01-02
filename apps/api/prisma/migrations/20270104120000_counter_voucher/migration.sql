ALTER TABLE "gift_voucher_use" ADD COLUMN "counter_sale_id" UUID,
  ADD CONSTRAINT "gift_voucher_use_counter_sale_id_fkey"
    FOREIGN KEY ("counter_sale_id") REFERENCES "counter_sale"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "gift_voucher_use_counter_checkout"
    CHECK ("counter_sale_id" IS NULL OR ("appointment_id" IS NULL AND "checkout"));

CREATE UNIQUE INDEX "gift_voucher_use_counter_sale_id_key" ON "gift_voucher_use"("counter_sale_id");
