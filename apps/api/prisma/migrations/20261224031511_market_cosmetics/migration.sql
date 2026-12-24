-- All pre-existing orders belong to the salon, including products listed in both channels.
CREATE TYPE "shop_order_source" AS ENUM ('salon', 'market');
ALTER TABLE "shop_order" ADD COLUMN "source" "shop_order_source" NOT NULL DEFAULT 'salon';
ALTER TABLE "country_settings" ADD COLUMN "require_market_cosmetics" BOOLEAN NOT NULL DEFAULT false;

-- Checkout resolves one of two server-issued references to the same physical product.
ALTER TABLE "product" ADD COLUMN "market_offer_id" UUID NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX "product_market_offer_id_key" ON "product"("market_offer_id");
