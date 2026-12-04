-- CreateEnum
CREATE TYPE "shop_order_status" AS ENUM ('new', 'accepted', 'shipped', 'delivered', 'cancelled');

-- AlterTable
ALTER TABLE "location" ADD COLUMN     "free_shipping_from_grosze" INTEGER,
ADD COLUMN     "shipping_note" TEXT,
ADD COLUMN     "shipping_price_grosze" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "product_sale" ALTER COLUMN "appointment_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "shop_order_code" (
    "location_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shop_order_code_pkey" PRIMARY KEY ("location_id","email")
);

-- CreateTable
CREATE TABLE "shop_order" (
    "id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "person_id" UUID,
    "token_hash" TEXT NOT NULL,
    "status" "shop_order_status" NOT NULL DEFAULT 'new',
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "street" TEXT NOT NULL,
    "postal_code" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "country" TEXT NOT NULL DEFAULT 'PL',
    "locale" "locale" NOT NULL,
    "currency" TEXT NOT NULL,
    "shipping_grosze" INTEGER NOT NULL,
    "total_grosze" INTEGER NOT NULL,
    "carrier" TEXT,
    "tracking_number" TEXT,
    "delivered_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shop_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_order_item" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "product_id" UUID,
    "name" TEXT NOT NULL,
    "unit_price_grosze" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "sale_id" UUID,

    CONSTRAINT "shop_order_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_order_mail" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "recipient" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "locale" "locale" NOT NULL,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shop_order_mail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shop_order_token_hash_key" ON "shop_order"("token_hash");

-- CreateIndex
CREATE INDEX "shop_order_location_id_created_at_idx" ON "shop_order"("location_id", "created_at");

-- CreateIndex
CREATE INDEX "shop_order_person_id_created_at_idx" ON "shop_order"("person_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "shop_order_item_sale_id_key" ON "shop_order_item"("sale_id");

-- CreateIndex
CREATE INDEX "shop_order_item_product_id_idx" ON "shop_order_item"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "shop_order_item_order_id_product_id_key" ON "shop_order_item"("order_id", "product_id");

-- CreateIndex
CREATE INDEX "shop_order_mail_next_attempt_at_idx" ON "shop_order_mail"("next_attempt_at");

-- AddForeignKey
ALTER TABLE "shop_order_code" ADD CONSTRAINT "shop_order_code_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_order" ADD CONSTRAINT "shop_order_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_order" ADD CONSTRAINT "shop_order_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_order_item" ADD CONSTRAINT "shop_order_item_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shop_order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_order_item" ADD CONSTRAINT "shop_order_item_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_order_item" ADD CONSTRAINT "shop_order_item_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "product_sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_order_mail" ADD CONSTRAINT "shop_order_mail_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shop_order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
