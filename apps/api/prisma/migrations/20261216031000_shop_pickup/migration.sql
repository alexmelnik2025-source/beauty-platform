-- Existing orders remain courier orders. A pickup has no delivery address.
ALTER TABLE "shop_order"
  ADD COLUMN "pickup_at" TIMESTAMPTZ(3),
  ALTER COLUMN "phone" DROP NOT NULL,
  ALTER COLUMN "street" DROP NOT NULL,
  ALTER COLUMN "postal_code" DROP NOT NULL,
  ALTER COLUMN "city" DROP NOT NULL;

CREATE INDEX "shop_order_location_id_pickup_at_idx" ON "shop_order" ("location_id", "pickup_at");
