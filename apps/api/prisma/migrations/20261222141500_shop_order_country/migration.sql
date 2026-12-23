BEGIN;

ALTER TABLE shop_order
    ADD COLUMN origin_country TEXT,
    ADD COLUMN destination_country TEXT,
    ADD COLUMN shipping_currency TEXT;

ALTER TABLE shop_order_item ADD COLUMN currency TEXT;

-- Legacy orders priced all lines and shipping in the order currency. The recorded
-- country was the destination. A shop's current address cannot prove its old origin.
UPDATE shop_order
SET destination_country = country, shipping_currency = currency;

UPDATE shop_order_item i
SET currency = o.currency
FROM shop_order o
WHERE i.order_id = o.id;

COMMIT;
