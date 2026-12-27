-- stock_hold counts only open orders. Without this index every check of free stock read all
-- orders ever made; closed ones are not in it.
CREATE INDEX shop_order_open_idx ON shop_order (id) WHERE status IN ('new', 'accepted', 'shipped');
