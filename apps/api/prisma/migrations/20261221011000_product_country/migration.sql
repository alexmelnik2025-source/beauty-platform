BEGIN;

CREATE TYPE sale_market_source AS ENUM ('unknown', 'location', 'product', 'order');

ALTER TABLE product
    ADD COLUMN country CHAR(2) REFERENCES country(iso2) ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD COLUMN currency CHAR(3),
    ADD CONSTRAINT product_market_pair CHECK (
        (country IS NULL) = (currency IS NULL) AND currency ~ '^[A-Z]{3}$'
    );

ALTER TABLE product_sale
    ADD COLUMN country CHAR(2) REFERENCES country(iso2) ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD COLUMN currency CHAR(3),
    ADD COLUMN market_source sale_market_source NOT NULL DEFAULT 'unknown',
    ADD CONSTRAINT product_sale_market_pair CHECK (
        (country IS NULL) = (currency IS NULL) AND currency ~ '^[A-Z]{3}$'
        AND (market_source = 'unknown') = (country IS NULL)
    );

-- Backfill only the new columns. Current offers used the location's currency before this migration.
-- Unresolved pairs remain NULL and cannot be purchased. Suspension does not erase a currency.
UPDATE product p
SET country = l.country, currency = l.currency
FROM location l JOIN country_settings c ON c.country_code = l.country AND c.currency = l.currency
WHERE p.location_id = l.id AND p.country IS NULL
  AND c.currency_precision = 2 AND c.valid_from <= CURRENT_TIMESTAMP
  AND (c.valid_to IS NULL OR CURRENT_TIMESTAMP < c.valid_to);

-- An order is the original price agreement, even if the shop later moved.
-- Check the linked line and the version when the order was placed, never today's product.
UPDATE product_sale s
SET country = o.country, currency = o.currency, market_source = 'order'
FROM shop_order_item i JOIN shop_order o ON o.id = i.order_id
JOIN country_settings c ON c.country_code = o.country AND c.currency = o.currency
WHERE s.market_source = 'unknown' AND i.sale_id = s.id AND s.appointment_id IS NULL
  AND o.location_id = s.location_id AND o.created_at <= s.created_at
  AND i.product_id IS NOT DISTINCT FROM s.product_id
  AND i.quantity = s.quantity AND i.unit_price_grosze = s.unit_price_grosze
  AND c.currency_precision = 2 AND c.valid_from <= o.created_at
  AND (c.valid_to IS NULL OR o.created_at < c.valid_to);

-- Visit sales have no order snapshot. A location last edited after the price was agreed
-- cannot prove its country or currency then. Do not fall back from a conflicting order.
UPDATE product_sale s
SET country = l.country, currency = l.currency, market_source = 'location'
FROM location l JOIN country_settings c ON c.country_code = l.country AND c.currency = l.currency,
     appointment a
WHERE s.market_source = 'unknown' AND s.location_id = l.id
  AND a.id = s.appointment_id AND a.location_id = l.id
  AND NOT EXISTS (SELECT 1 FROM shop_order_item i WHERE i.sale_id = s.id)
  AND l.updated_at <= s.created_at
  AND c.currency_precision = 2 AND c.valid_from <= s.created_at
  AND (c.valid_to IS NULL OR s.created_at < c.valid_to)
  AND NOT EXISTS (
      SELECT 1 FROM product_reservation r WHERE r.sale_id = s.id
        AND (r.created_at < l.updated_at OR r.created_at < c.valid_from OR r.created_at > s.created_at
             OR r.location_id <> l.id OR r.appointment_id <> a.id
             OR r.product_id IS DISTINCT FROM s.product_id
             OR r.quantity <> s.quantity OR r.unit_price_grosze <> s.unit_price_grosze)
  );

COMMIT;
