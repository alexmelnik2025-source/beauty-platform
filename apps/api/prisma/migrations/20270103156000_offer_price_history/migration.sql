BEGIN;

-- The open interval lives on the offer. Never infer earlier prices from created_at
-- or the seller's comparison price, including for promotions already in progress.
ALTER TABLE product
  ADD COLUMN price_since timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN lowest_price_30d_grosze integer;
-- Use a stable default for the backfill to avoid rewriting the whole table.
ALTER TABLE product ALTER COLUMN price_since SET DEFAULT clock_timestamp();

CREATE TABLE offer_price_history (
  id bigserial PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  country char(2) NOT NULL,
  currency char(3) NOT NULL,
  catalog_product_id uuid,
  variant_label text,
  price_grosze integer NOT NULL,
  started_at timestamptz(6) NOT NULL,
  ended_at timestamptz(6) NOT NULL,
  CHECK (started_at < ended_at)
);
CREATE INDEX offer_price_history_product_id_ended_at_idx
  ON offer_price_history(product_id, ended_at);

-- All writers (including imports) hold the product row lock. Close its old
-- interval and freeze the reference in that same write, never at read time.
CREATE FUNCTION record_offer_price() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  cutoff timestamptz;
BEGIN
  IF (OLD.price_grosze, OLD.active, OLD.status, OLD.in_salon_shop, OLD.country,
      OLD.currency, OLD.catalog_product_id, OLD.variant_label)
     IS NOT DISTINCT FROM
     (NEW.price_grosze, NEW.active, NEW.status, NEW.in_salon_shop, NEW.country,
      NEW.currency, NEW.catalog_product_id, NEW.variant_label) THEN
    IF NEW.compare_at_price_grosze IS DISTINCT FROM OLD.compare_at_price_grosze THEN
      NEW.lowest_price_30d_grosze := NULL;
    END IF;
    RETURN NEW;
  END IF;

  NEW.price_since := clock_timestamp();
  NEW.lowest_price_30d_grosze := NULL;
  IF OLD.active AND OLD.status = 'active' AND OLD.in_salon_shop
     AND OLD.country IS NOT NULL AND OLD.currency IS NOT NULL
     AND OLD.price_since < NEW.price_since THEN
    INSERT INTO offer_price_history
      (product_id, country, currency, catalog_product_id, variant_label,
       price_grosze, started_at, ended_at)
    VALUES (OLD.id, OLD.country, OLD.currency, OLD.catalog_product_id, OLD.variant_label,
            OLD.price_grosze, OLD.price_since, NEW.price_since);
  END IF;

  IF NEW.active AND NEW.status = 'active' AND NEW.in_salon_shop
     AND NEW.compare_at_price_grosze > NEW.price_grosze AND NEW.price_grosze < OLD.price_grosze THEN
    cutoff := NEW.price_since - interval '720 hours';
    -- [cutoff, reduction) includes the price already in force at the boundary.
    -- A gap (e.g. an unpublished offer) invalidates the entire comparison.
    SELECT min(price_grosze) INTO NEW.lowest_price_30d_grosze
      FROM offer_price_history
     WHERE product_id = NEW.id AND ended_at > cutoff AND ended_at <= NEW.price_since
       AND country = NEW.country AND currency = NEW.currency
       AND catalog_product_id IS NOT DISTINCT FROM NEW.catalog_product_id
       AND variant_label IS NOT DISTINCT FROM NEW.variant_label
    HAVING range_agg(tstzrange(started_at, ended_at)) @> tstzrange(cutoff, NEW.price_since);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER product_price_change
BEFORE UPDATE OF price_grosze, compare_at_price_grosze, active, status, in_salon_shop,
  country, currency, catalog_product_id, variant_label ON product
FOR EACH ROW EXECUTE FUNCTION record_offer_price();

COMMIT;
