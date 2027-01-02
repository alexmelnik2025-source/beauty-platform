-- Only movements recorded locally after this migration are eligible for delivery.
CREATE TABLE "base_stock_outbox" (
    "movement_id" UUID PRIMARY KEY REFERENCES "stock_movement"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "product_id" UUID NOT NULL REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "integration_id" UUID,
    "external_ref" TEXT NOT NULL,
    "warehouse_id" TEXT,
    "reservation_id" UUID REFERENCES "product_reservation"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "base_before" INTEGER,
    "target" INTEGER,
    "attempted_at" TIMESTAMPTZ(3),
    "confirmed_at" TIMESTAMPTZ(3)
);

CREATE INDEX "base_stock_outbox_product_id_confirmed_at_idx" ON "base_stock_outbox"("product_id", "confirmed_at");
CREATE INDEX "base_stock_outbox_reservation_id_idx" ON "base_stock_outbox"("reservation_id");
