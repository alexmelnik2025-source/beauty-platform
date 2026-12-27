-- The salon is told in the app and by push about a new shop order and one its client cancelled.
ALTER TABLE "staff_alert_settings" ADD COLUMN "shop_orders" BOOLEAN NOT NULL DEFAULT true;
