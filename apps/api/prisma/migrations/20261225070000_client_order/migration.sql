-- AlterTable
ALTER TABLE "shop_order" ADD COLUMN     "client_order_id" UUID,
ADD COLUMN     "seller_id" UUID;

-- CreateTable
CREATE TABLE "client_order" (
    "id" UUID NOT NULL,
    "person_id" UUID,
    "idempotency_key" TEXT,
    "basket_version" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_order_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "client_order_person_id_idempotency_key_key" ON "client_order"("person_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "shop_order_seller_id_idx" ON "shop_order"("seller_id");

-- CreateIndex
CREATE UNIQUE INDEX "shop_order_client_order_id_location_id_seller_id_key" ON "shop_order"("client_order_id", "location_id", "seller_id");

-- AddForeignKey
ALTER TABLE "client_order" ADD CONSTRAINT "client_order_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_order" ADD CONSTRAINT "shop_order_client_order_id_fkey" FOREIGN KEY ("client_order_id") REFERENCES "client_order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_order" ADD CONSTRAINT "shop_order_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "seller"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Backfill. Every order so far becomes the only part of its own client order, under the same ID.
-- Safe to run again, e.g. for orders an older server wrote during the deployment. Amounts,
-- status links, pickup times, sales and queued e-mails are not touched.
INSERT INTO client_order (id, person_id, created_at)
SELECT o.id, o.person_id, o.created_at FROM shop_order o
WHERE o.client_order_id IS NULL
ON CONFLICT (id) DO NOTHING;

UPDATE shop_order o SET
  client_order_id = o.id,
  seller_id = (
    SELECT s.id FROM seller s
    WHERE s.id = ANY (SELECT i.seller_id FROM shop_order_item i WHERE i.order_id = o.id)
      AND NOT EXISTS (
        SELECT 1 FROM shop_order_item i
        WHERE i.order_id = o.id AND i.seller_id IS DISTINCT FROM s.id
      )
  )
WHERE o.client_order_id IS NULL;
