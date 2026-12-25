ALTER TABLE "location"
  ADD COLUMN "shop_low_stock_at" INTEGER,
  ADD COLUMN "shop_paused" BOOLEAN NOT NULL DEFAULT false;
