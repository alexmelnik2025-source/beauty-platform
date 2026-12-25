-- Unknown for orders cancelled earlier, so it stays empty for them.
ALTER TABLE "shop_order" ADD COLUMN "cancelled_at" TIMESTAMPTZ(3);
