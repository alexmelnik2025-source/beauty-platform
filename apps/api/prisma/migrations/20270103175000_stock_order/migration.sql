-- N75: what the salon means to order from a supplier. VIBNI never buys or sends anything itself.
ALTER TABLE "product" ADD COLUMN "pack_size" INTEGER CHECK ("pack_size" BETWEEN 1 AND 100000);

CREATE TYPE "stock_order_status" AS ENUM ('draft', 'sent', 'received', 'closed');
CREATE TABLE "stock_order" (
    "id" UUID PRIMARY KEY,
    "location_id" UUID NOT NULL REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "supplier" TEXT,
    "status" "stock_order_status" NOT NULL DEFAULT 'draft',
    "version" INTEGER NOT NULL DEFAULT 1,
    "lead_days" INTEGER NOT NULL CHECK ("lead_days" BETWEEN 0 AND 365),
    "reserve_weeks" INTEGER NOT NULL CHECK ("reserve_weeks" BETWEEN 0 AND 52),
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_by_user_id" UUID,
    "sent_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3)
);
CREATE INDEX "stock_order_location_id_status_idx" ON "stock_order"("location_id", "status");
-- One draft for each supplier, whoever opens the screen.
CREATE UNIQUE INDEX "stock_order_draft_key" ON "stock_order"("location_id", lower(coalesce("supplier", ''))) WHERE "status" = 'draft';

CREATE TABLE "stock_order_line" (
    "id" UUID PRIMARY KEY,
    "order_id" UUID NOT NULL REFERENCES "stock_order"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "product_id" UUID REFERENCES "product"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL CHECK ("quantity" BETWEEN 0 AND 100000),
    "received_quantity" INTEGER NOT NULL DEFAULT 0 CHECK ("received_quantity" >= 0)
);
CREATE UNIQUE INDEX "stock_order_line_order_id_product_id_key" ON "stock_order_line"("order_id", "product_id");
CREATE INDEX "stock_order_line_product_id_idx" ON "stock_order_line"("product_id");

ALTER TABLE "stock_delivery" ADD COLUMN "order_id" UUID REFERENCES "stock_order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "stock_delivery_order_id_idx" ON "stock_delivery"("order_id");
