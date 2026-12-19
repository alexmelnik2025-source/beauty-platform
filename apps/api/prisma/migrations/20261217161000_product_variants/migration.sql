-- Keep every stock row and all its references. Its catalogue card groups the variants.
CREATE TYPE "product_status" AS ENUM ('draft', 'active');
ALTER TABLE "location" ADD COLUMN "market_verified" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "product"
  ADD COLUMN "status" "product_status" NOT NULL DEFAULT 'active',
  ADD COLUMN "draft_data" JSONB,
  ADD COLUMN "variant_label" TEXT,
  ADD COLUMN "variant_photo_id" UUID,
  ADD COLUMN "sku" TEXT,
  ADD COLUMN "compare_at_price_grosze" INTEGER,
  ADD COLUMN "weight_grams" INTEGER,
  ADD COLUMN "courier" BOOLEAN,
  ADD CONSTRAINT "draft_not_for_sale" CHECK ("status" <> 'draft' OR NOT "active");
ALTER TABLE "catalog_product"
  ADD COLUMN "product_type" TEXT,
  ADD COLUMN "variant_codes" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "photo"
  ADD COLUMN "staged" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "gallery_card_id" UUID REFERENCES "catalog_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "photo_gallery_card_id_idx" ON "photo"("gallery_card_id");
