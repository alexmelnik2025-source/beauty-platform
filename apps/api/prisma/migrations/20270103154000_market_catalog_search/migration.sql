-- Trusted extension on PostgreSQL 17. The migration role needs CREATE on the database.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE FUNCTION market_fold(value text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT lower(translate(coalesce(value, ''), 'ĄĆĘŁŃÓŚŹŻąćęłńóśźż', 'ACELNOSZZacelnoszz'))
$$;

CREATE INDEX catalog_market_text_idx ON catalog_product
  USING gin (market_fold(coalesce(brand, '') || ' ' || name) gin_trgm_ops);
CREATE INDEX catalog_market_codes_idx ON catalog_product USING gin (variant_codes);
CREATE INDEX product_market_variant_idx ON product
  USING gin (market_fold(variant_label) gin_trgm_ops)
  WHERE active AND status = 'active' AND in_salon_shop AND in_marketplace;
CREATE INDEX product_market_card_idx ON product (country, currency, catalog_product_id, price_grosze)
  WHERE active AND status = 'active' AND in_salon_shop AND in_marketplace;

-- One insertion, deletion, substitution or adjacent transposition in a whole word.
-- Called only for alphabetic queries of at least four characters after a literal miss.
CREATE FUNCTION market_typo(value text, term text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS $$
DECLARE
  word text;
  i integer;
BEGIN
  FOREACH word IN ARRAY regexp_split_to_array(value, '[^[:alnum:]]+') LOOP
    CONTINUE WHEN abs(length(word) - length(term)) > 1;
    i := 1;
    WHILE i <= least(length(word), length(term)) AND substr(word, i, 1) = substr(term, i, 1) LOOP
      i := i + 1;
    END LOOP;
    IF substr(word, i + 1) = substr(term, i)
      OR substr(word, i) = substr(term, i + 1)
      OR substr(word, i + 1) = substr(term, i + 1)
      OR (substr(word, i, 1) = substr(term, i + 1, 1)
          AND substr(term, i, 1) = substr(word, i + 1, 1)
          AND substr(word, i + 2) = substr(term, i + 2)) THEN
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END;
$$;
