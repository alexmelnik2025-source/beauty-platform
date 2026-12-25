-- The percentage of the promo code as it was when the visit took it, so that editing the code
-- later does not change what the visit shows. Null: an amount code, or a visit saved before this.
ALTER TABLE "appointment" ADD COLUMN     "promo_percent" INTEGER;

ALTER TABLE "appointment" ADD CONSTRAINT "appointment_promo_percent" CHECK (
  "promo_percent" BETWEEN 1 AND 100
);
