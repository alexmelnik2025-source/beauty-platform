-- AlterTable
ALTER TABLE "shop_order_item" ADD COLUMN     "recommendation_id" UUID,
ADD COLUMN     "seller_id" UUID;

-- CreateTable
CREATE TABLE "recommendation" (
    "id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "recipient_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recommendation_item" (
    "recommendation_id" UUID NOT NULL,
    "market_offer_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,

    CONSTRAINT "recommendation_item_pkey" PRIMARY KEY ("recommendation_id","market_offer_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "recommendation_appointment_id_key" ON "recommendation"("appointment_id");

-- CreateIndex
CREATE INDEX "recommendation_staff_id_idx" ON "recommendation"("staff_id");

-- CreateIndex
CREATE INDEX "shop_order_item_recommendation_id_idx" ON "shop_order_item"("recommendation_id");

-- AddForeignKey
ALTER TABLE "recommendation" ADD CONSTRAINT "recommendation_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recommendation_item" ADD CONSTRAINT "recommendation_item_recommendation_id_fkey" FOREIGN KEY ("recommendation_id") REFERENCES "recommendation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
