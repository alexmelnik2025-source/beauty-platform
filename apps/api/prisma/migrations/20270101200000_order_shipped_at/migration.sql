-- When a parcel was sent. An order on its way stops holding a client's account 30 days later.
ALTER TABLE "shop_order" ADD COLUMN "shipped_at" TIMESTAMPTZ(3);

-- Nobody knows when the parcels on their way now were sent: their 30 days start today.
UPDATE "shop_order" SET "shipped_at" = now() WHERE "status" = 'shipped';
