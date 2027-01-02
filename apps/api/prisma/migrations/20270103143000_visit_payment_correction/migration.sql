-- CreateTable
CREATE TABLE "visit_payment_correction" (
    "id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "refunded" BOOLEAN NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "actor_name" TEXT NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "paid_at" TIMESTAMPTZ(3) NOT NULL,
    "payment_method" "payment_method",
    "checkout_method" TEXT,
    "price_grosze" INTEGER NOT NULL,
    "list_price_grosze" INTEGER,
    "discount_grosze" INTEGER NOT NULL,
    "products_grosze" INTEGER NOT NULL,
    "split_cash_grosze" INTEGER NOT NULL,
    "bonus_service_grosze" INTEGER NOT NULL,
    "bonus_product_grosze" INTEGER NOT NULL,
    "voucher_grosze" INTEGER NOT NULL,
    "checkout_voucher_grosze" INTEGER NOT NULL,
    "tip_grosze" INTEGER NOT NULL,
    "tip_method" "payment_method",
    "tip_paid_out" BOOLEAN NOT NULL,
    "service_tax_grosze" INTEGER NOT NULL DEFAULT 0,
    "product_tax_grosze" INTEGER NOT NULL DEFAULT 0,
    "service_tax_rate" INTEGER,
    "product_tax_rate" INTEGER,

    CONSTRAINT "visit_payment_correction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "visit_payment_correction_location_id_recorded_at_idx" ON "visit_payment_correction"("location_id", "recorded_at");

-- CreateIndex
CREATE UNIQUE INDEX "visit_payment_correction_appointment_id_version_key" ON "visit_payment_correction"("appointment_id", "version");

-- AddForeignKey
ALTER TABLE "visit_payment_correction" ADD CONSTRAINT "visit_payment_correction_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
