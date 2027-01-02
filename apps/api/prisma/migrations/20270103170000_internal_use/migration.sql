-- N70 "Do pracy": pieces taken from the shelf for work. The count stays product.stock_quantity.
ALTER TYPE "stock_movement_kind" ADD VALUE 'internal_use';
ALTER TYPE "stock_movement_kind" ADD VALUE 'internal_use_removed';

-- The purchase price is the one of that day; null = it was not written then.
CREATE TABLE "stock_internal_use" (
    "id" UUID PRIMARY KEY,
    "location_id" UUID NOT NULL REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "product_id" UUID REFERENCES "product"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "movement_id" UUID NOT NULL REFERENCES "stock_movement"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
    "unit_cost_grosze" INTEGER CHECK ("unit_cost_grosze" >= 0),
    "currency" CHAR(3),
    "staff_id" UUID REFERENCES "staff_member"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_user_id" UUID
);
CREATE UNIQUE INDEX "stock_internal_use_movement_id_key" ON "stock_internal_use"("movement_id");
CREATE INDEX "stock_internal_use_location_id_created_at_idx" ON "stock_internal_use"("location_id", "created_at");
CREATE INDEX "stock_internal_use_location_id_cancelled_at_idx" ON "stock_internal_use"("location_id", "cancelled_at");
CREATE INDEX "stock_internal_use_product_id_idx" ON "stock_internal_use"("product_id");
CREATE INDEX "stock_internal_use_staff_id_idx" ON "stock_internal_use"("staff_id");
