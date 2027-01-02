-- N72: what a delivery cost is written down with the delivery, so an old one keeps its own price.
ALTER TABLE "stock_movement" ADD COLUMN "cost_grosze" BIGINT CHECK ("cost_grosze" >= 0);

-- Until now a report multiplied every delivery by today's price. Keep what it shows at this moment.
UPDATE "stock_movement" m SET "cost_grosze" = m."change"::bigint * p."purchase_price_grosze"
FROM "product" p
WHERE m."kind" = 'delivery' AND m."change" > 0
  AND p."id" = m."product_id" AND p."purchase_price_grosze" IS NOT NULL;
UPDATE "stock_movement" m SET "cost_grosze" = m."change"::bigint * p."purchase_price_grosze"
FROM "archived_stock_product" p
WHERE m."kind" = 'delivery' AND m."change" > 0
  AND p."id" = m."archived_product_id" AND p."purchase_price_grosze" IS NOT NULL;

CREATE TABLE "stock_delivery" (
    "id" UUID PRIMARY KEY,
    "location_id" UUID NOT NULL REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "supplier" TEXT,
    "currency" CHAR(3) NOT NULL,
    "exchange_rate" DECIMAL(14,6) CHECK ("exchange_rate" > 0),
    "shipping_grosze" INTEGER CHECK ("shipping_grosze" >= 0),
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "stock_delivery_location_id_created_at_idx" ON "stock_delivery"("location_id", "created_at");

CREATE TABLE "stock_delivery_line" (
    "id" UUID PRIMARY KEY,
    "delivery_id" UUID NOT NULL REFERENCES "stock_delivery"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "movement_id" UUID NOT NULL REFERENCES "stock_movement"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "product_id" UUID REFERENCES "product"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
    "unit_price_grosze" INTEGER CHECK ("unit_price_grosze" >= 0),
    "unit_cost_grosze" INTEGER CHECK ("unit_cost_grosze" >= 0),
    "lot_code" TEXT,
    "expires_on" DATE
);
CREATE UNIQUE INDEX "stock_delivery_line_movement_id_key" ON "stock_delivery_line"("movement_id");
CREATE INDEX "stock_delivery_line_delivery_id_idx" ON "stock_delivery_line"("delivery_id");
CREATE INDEX "stock_delivery_line_product_id_idx" ON "stock_delivery_line"("product_id");
