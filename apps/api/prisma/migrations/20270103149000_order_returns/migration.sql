-- CreateEnum
CREATE TYPE "shop_return_kind" AS ENUM ('withdrawal', 'damaged', 'wrong_item', 'complaint');

-- CreateEnum
CREATE TYPE "shop_return_status" AS ENUM ('submitted', 'accepted', 'received', 'refunded', 'rejected');

-- CreateTable
CREATE TABLE "shop_return" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "kind" "shop_return_kind" NOT NULL,
    "description" TEXT,
    "status" "shop_return_status" NOT NULL DEFAULT 'submitted',
    "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "accepted_at" TIMESTAMPTZ(3),
    "received_at" TIMESTAMPTZ(3),
    "rejected_at" TIMESTAMPTZ(3),
    "rejection_reason" TEXT,
    "refund_grosze" INTEGER CHECK ("refund_grosze" > 0),
    "refund_date" DATE,
    "refunded_by_id" UUID,

    CONSTRAINT "shop_return_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_return_item" (
    "return_id" UUID NOT NULL,
    "order_item_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
    "resellable" INTEGER CHECK ("resellable" BETWEEN 0 AND "quantity"),

    CONSTRAINT "shop_return_item_pkey" PRIMARY KEY ("return_id","order_item_id")
);

-- CreateTable
CREATE TABLE "shop_return_photo" (
    "return_id" UUID NOT NULL,
    "slot" INTEGER NOT NULL CHECK ("slot" BETWEEN 1 AND 4),
    "content_type" TEXT NOT NULL,
    "data" BYTEA NOT NULL,

    CONSTRAINT "shop_return_photo_pkey" PRIMARY KEY ("return_id","slot")
);

-- CreateIndex
CREATE UNIQUE INDEX "shop_return_order_id_request_id_key" ON "shop_return"("order_id", "request_id");

-- CreateIndex
CREATE INDEX "shop_return_item_order_item_id_idx" ON "shop_return_item"("order_item_id");

-- AddForeignKey
ALTER TABLE "shop_return" ADD CONSTRAINT "shop_return_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shop_order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_return_item" ADD CONSTRAINT "shop_return_item_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "shop_return"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_return_item" ADD CONSTRAINT "shop_return_item_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "shop_order_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_return_photo" ADD CONSTRAINT "shop_return_photo_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "shop_return"("id") ON DELETE CASCADE ON UPDATE CASCADE;
