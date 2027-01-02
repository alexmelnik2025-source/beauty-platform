-- Keep the reminder claim after the letter has left the queue.
ALTER TABLE shop_order ADD COLUMN reminded_for timestamptz(3);
ALTER TABLE shop_order_mail
  ADD COLUMN notice text,
  ADD COLUMN deadline timestamptz(3),
  ADD COLUMN pushed_at timestamptz(3);

CREATE INDEX shop_order_open_page ON shop_order (id) WHERE status IN ('new', 'accepted');
CREATE INDEX product_reservation_open_page ON product_reservation (id) WHERE status = 'reserved';
