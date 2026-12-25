-- The happy-hours discount that a promo code replaced on the visit. The code (and the coupon or
-- tier that may replace it) counts from the full price, so without this the saved happy-hours
-- price could not come back once those discounts are gone.
ALTER TABLE "appointment" ADD COLUMN     "replaced_happy_hour_percent" INTEGER;

ALTER TABLE "appointment" ADD CONSTRAINT "appointment_replaced_happy_hours" CHECK (
  "replaced_happy_hour_percent" IS NULL
  OR ("replaced_happy_hour_percent" BETWEEN 1 AND 100 AND "happy_hour_percent" IS NULL)
);
