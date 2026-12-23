-- (source, source_id) identifies one hold, even for multiple pieces. Read the
-- original rows so existing reservations need no copy or second release path.
-- A hold is for a product at a location, not for each of its LOT balances.
-- Untracked products keep their reservations if counting starts later.
CREATE VIEW stock_hold AS
SELECT 'visit'::text AS source, r.id AS source_id, r.location_id AS warehouse_id,
       r.product_id, r.quantity
FROM product_reservation r
JOIN appointment a ON a.id = r.appointment_id
WHERE r.product_id IS NOT NULL AND r.status = 'reserved'
  AND a.status IN ('confirmed', 'completed')
UNION ALL
SELECT 'order', i.id, o.location_id, i.product_id, i.quantity
FROM shop_order_item i
JOIN shop_order o ON o.id = i.order_id
WHERE i.product_id IS NOT NULL AND o.status IN ('new', 'accepted', 'shipped');
