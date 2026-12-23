BEGIN;

-- CreateTable
CREATE TABLE "product_variant" (
    "id" UUID NOT NULL,
    "catalog_product_id" UUID NOT NULL,
    "variant_key" TEXT NOT NULL,

    CONSTRAINT "product_variant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seller_offer" (
    "legacy_product_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "variant_id" UUID,

    CONSTRAINT "seller_offer_pkey" PRIMARY KEY ("legacy_product_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "product_variant_catalog_product_id_variant_key_key" ON "product_variant"("catalog_product_id", "variant_key");

-- CreateIndex
CREATE INDEX "seller_offer_seller_id_location_id_idx" ON "seller_offer"("seller_id", "location_id");

-- CreateIndex
CREATE INDEX "seller_offer_variant_id_idx" ON "seller_offer"("variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "seller_offer_location_id_legacy_product_id_key" ON "seller_offer"("location_id", "legacy_product_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_location_id_id_key" ON "product"("location_id", "id");

-- AddForeignKey
ALTER TABLE "product_variant" ADD CONSTRAINT "product_variant_catalog_product_id_fkey" FOREIGN KEY ("catalog_product_id") REFERENCES "catalog_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seller_offer" ADD CONSTRAINT "seller_offer_location_id_legacy_product_id_fkey" FOREIGN KEY ("location_id", "legacy_product_id") REFERENCES "product"("location_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "seller_offer" ADD CONSTRAINT "seller_offer_seller_id_location_id_fkey" FOREIGN KEY ("seller_id", "location_id") REFERENCES "seller_location"("seller_id", "location_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "seller_offer" ADD CONSTRAINT "seller_offer_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Only a code attached to this card by PF1 identifies a shared size. A local
-- label, SKU or an unrecognised barcode must never merge two sellers' sizes.
CREATE VIEW seller_offer_source AS
SELECT p.id AS product_id, p.location_id, c.id AS catalog_product_id,
       CASE
         WHEN p.barcode = ANY(c.variant_codes) THEN 'ean:' || p.barcode
         WHEN p.variant_label IS NULL AND COALESCE(cardinality(c.variant_codes), 0) = 0
           AND (p.barcode IS NULL OR p.barcode = c.ean
                OR p.barcode !~ '^([0-9]{8}|[0-9]{12,14})$') THEN 'default'
         ELSE 'product:' || p.id
       END AS variant_key,
       -- Keep an established assignment even if a second shop opens at this location.
       COALESCE(o.seller_id, (
         SELECT (array_agg(sl.seller_id))[1] FROM seller_location sl
         WHERE sl.location_id = p.location_id HAVING count(*) = 1
       )) AS seller_id
FROM product p
JOIN catalog_product c ON c.id = p.catalog_product_id
LEFT JOIN seller_offer o ON o.legacy_product_id = p.id
WHERE p.status = 'active';

-- The migration and subsequent writes use the same mapping. Never copy or
-- overwrite Product fields, even on a retry after a price or inventory change.
CREATE FUNCTION link_seller_offers(salon uuid, item uuid, card uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO product_variant (id, catalog_product_id, variant_key)
    SELECT gen_random_uuid(), catalog_product_id, variant_key
    FROM seller_offer_source
    WHERE (salon IS NULL OR location_id = salon) AND (item IS NULL OR product_id = item)
      AND (card IS NULL OR catalog_product_id = card)
    GROUP BY catalog_product_id, variant_key
    ON CONFLICT (catalog_product_id, variant_key) DO NOTHING;

    INSERT INTO seller_offer (legacy_product_id, location_id, seller_id, variant_id)
    SELECT s.product_id, s.location_id, s.seller_id, v.id
    FROM seller_offer_source s JOIN product_variant v USING (catalog_product_id, variant_key)
    WHERE (salon IS NULL OR s.location_id = salon) AND (item IS NULL OR s.product_id = item)
      AND (card IS NULL OR s.catalog_product_id = card) AND s.seller_id IS NOT NULL
    ON CONFLICT (legacy_product_id) DO UPDATE SET variant_id = EXCLUDED.variant_id
    WHERE seller_offer.variant_id IS DISTINCT FROM EXCLUDED.variant_id;
END;
$$;

-- Cover PF1 publication, the legacy products API and imports in their own
-- transaction. Ordinary price, flag and stock updates require no second write.
CREATE FUNCTION sync_product_offer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.catalog_product_id IS NULL OR NEW.status = 'draft' THEN
        IF TG_OP = 'UPDATE' THEN
            UPDATE seller_offer SET variant_id = NULL WHERE legacy_product_id = NEW.id;
        END IF;
    ELSE
        PERFORM link_seller_offers(NEW.location_id, NEW.id);
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER product_offer_link
AFTER INSERT OR UPDATE OF catalog_product_id, status, barcode, variant_label ON product
FOR EACH ROW EXECUTE FUNCTION sync_product_offer();

-- A05 also permits creating a seller after a location already has products.
CREATE FUNCTION link_location_offers() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM link_seller_offers(NEW.location_id, NULL);
    RETURN NULL;
END;
$$;

CREATE TRIGGER seller_location_offers
AFTER INSERT ON seller_location FOR EACH ROW EXECUTE FUNCTION link_location_offers();

-- A catalogue edit may confirm a previously unknown size, or withdraw a code.
CREATE FUNCTION link_card_offers() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM link_seller_offers(NULL, NULL, NEW.id);
    RETURN NULL;
END;
$$;

CREATE TRIGGER catalog_product_offers
AFTER UPDATE OF ean, variant_codes ON catalog_product FOR EACH ROW
WHEN (OLD.ean IS DISTINCT FROM NEW.ean OR OLD.variant_codes IS DISTINCT FROM NEW.variant_codes)
EXECUTE FUNCTION link_card_offers();

SELECT link_seller_offers(NULL, NULL);

-- Read-only pre-cutover report. Do not repair prices or enable channels implicitly.
CREATE VIEW seller_offer_review AS
SELECT p.id AS product_id, p.location_id, o.seller_id, reasons.issues
FROM product p
JOIN location l ON l.id = p.location_id
LEFT JOIN seller_offer_source s ON s.product_id = p.id
LEFT JOIN seller_offer o ON o.legacy_product_id = p.id
LEFT JOIN product_variant v ON v.id = o.variant_id
CROSS JOIN LATERAL (
    SELECT array_remove(ARRAY[
        CASE WHEN s.product_id IS NULL THEN 'missing_card'
             WHEN s.seller_id IS NULL THEN 'unresolved_seller'
             WHEN o.legacy_product_id IS NULL THEN 'missing_offer'
             WHEN (v.catalog_product_id, v.variant_key) IS DISTINCT FROM (s.catalog_product_id, s.variant_key)
             THEN 'variant_mismatch' END,
        CASE WHEN s.variant_key LIKE 'product:%' THEN 'unconfirmed_variant' END,
        CASE WHEN (p.country, p.currency) IS DISTINCT FROM (l.country, l.currency) THEN 'market_mismatch' END,
        CASE WHEN p.price_grosze < 0 OR p.purchase_price_grosze < 0 OR p.compare_at_price_grosze < 0
             THEN 'invalid_price' END,
        CASE WHEN p.in_marketplace AND (NOT p.in_salon_shop OR p.catalog_product_id IS NULL)
             THEN 'invalid_channels' END
    ], NULL) AS issues
) reasons
WHERE p.status = 'active' AND (p.catalog_product_id IS NOT NULL OR p.in_marketplace)
  AND cardinality(reasons.issues) > 0;

COMMIT;
