-- A deleted product leaves the catalogue (including its barcode and live
-- balances). Keep the last report values once, shared by all its movements.
CREATE TABLE archived_stock_product (
  id uuid PRIMARY KEY,
  location_id uuid NOT NULL REFERENCES location(id) ON DELETE CASCADE,
  name text NOT NULL,
  price_grosze integer NOT NULL,
  purchase_price_grosze integer,
  supplier text
);
CREATE INDEX archived_stock_product_location_id_idx ON archived_stock_product(location_id);

ALTER TABLE stock_movement
  ALTER COLUMN product_id DROP NOT NULL,
  ADD COLUMN archived_product_id uuid REFERENCES archived_stock_product(id) ON DELETE CASCADE,
  ADD CONSTRAINT stock_movement_one_product CHECK (num_nonnulls(product_id, archived_product_id) = 1);
CREATE INDEX stock_movement_archived_product_id_created_at_idx ON stock_movement(archived_product_id, created_at);
