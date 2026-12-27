-- AlterTable
ALTER TABLE "appointment" ADD COLUMN     "promo_code_id" UUID,
ADD COLUMN     "promo_code_text" VARCHAR(20),
ADD COLUMN     "promo_discount_grosze" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "promo_code" (
    "id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "percent" INTEGER,
    "amount_grosze" INTEGER,
    "service_ids" UUID[],
    "valid_until" DATE,
    "stopped_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "promo_code_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "promo_code_location_id_code_key" ON "promo_code"("location_id", "code");

-- AddForeignKey
ALTER TABLE "promo_code" ADD CONSTRAINT "promo_code_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_promo_code_id_fkey" FOREIGN KEY ("promo_code_id") REFERENCES "promo_code"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE promo_code ADD CONSTRAINT promo_code_terms CHECK (
  char_length(code) BETWEEN 4 AND 20 AND
  num_nonnulls(percent, amount_grosze) = 1 AND
  (percent IS NULL OR percent BETWEEN 1 AND 100) AND
  (amount_grosze IS NULL OR amount_grosze BETWEEN 1 AND 10000000)
);

ALTER TABLE appointment ADD CONSTRAINT appointment_promo_discount CHECK (
  (promo_code_id IS NULL AND promo_code_text IS NULL AND promo_discount_grosze = 0)
  OR (promo_code_id IS NOT NULL AND promo_code_text IS NOT NULL
      AND promo_discount_grosze > 0 AND promo_discount_grosze <= discount_grosze
      AND tier_discount_grosze = 0 AND happy_hour_percent IS NULL)
);

-- Cancellation releases the claim in the status update itself. No-shows still count.
CREATE UNIQUE INDEX appointment_promo_customer_key ON appointment (promo_code_id, customer_id)
  WHERE promo_code_id IS NOT NULL AND status <> 'cancelled';
