BEGIN;

-- CreateTable
CREATE TABLE "warehouse" (
    "location_id" UUID NOT NULL,

    CONSTRAINT "warehouse_pkey" PRIMARY KEY ("location_id")
);

-- CreateTable
CREATE TABLE "lot" (
    "id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "manufacturer" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "expires_on" DATE,
    "pao_months" INTEGER,
    "recalled_at" TIMESTAMPTZ(3),

    CONSTRAINT "lot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_balance" (
    "id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "lot_id" UUID,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "stock_balance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lot_movement" (
    "id" BIGSERIAL NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "lot_id" UUID,
    "quantity_before" INTEGER,
    "quantity_after" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lot_movement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "lot_variant_id_manufacturer_code_key" ON "lot"("variant_id", "manufacturer", "code");

-- CreateIndex
CREATE INDEX "stock_balance_lot_id_idx" ON "stock_balance"("lot_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_balance_product_id_warehouse_id_lot_id_key" ON "stock_balance"("product_id", "warehouse_id", "lot_id") NULLS NOT DISTINCT;

-- CreateIndex
CREATE INDEX "lot_movement_product_id_id_idx" ON "lot_movement"("product_id", "id");

-- CreateIndex
CREATE INDEX "lot_movement_lot_id_idx" ON "lot_movement"("lot_id");

-- AddForeignKey
ALTER TABLE "warehouse" ADD CONSTRAINT "warehouse_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lot" ADD CONSTRAINT "lot_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_balance" ADD CONSTRAINT "stock_balance_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouse"("location_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balance" ADD CONSTRAINT "stock_balance_warehouse_id_product_id_fkey" FOREIGN KEY ("warehouse_id", "product_id") REFERENCES "product"("location_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_balance" ADD CONSTRAINT "stock_balance_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "lot"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lot_movement" ADD CONSTRAINT "lot_movement_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouse"("location_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lot_movement" ADD CONSTRAINT "lot_movement_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "lot"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE lot ADD CHECK (btrim(manufacturer) <> '' AND btrim(code) <> '' AND pao_months > 0);
ALTER TABLE stock_balance ADD CHECK (quantity >= 0);

-- A correction must not rewrite which batch an earlier movement referred to.
CREATE FUNCTION keep_lot_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Cannot change the variant, manufacturer or code of a LOT';
END;
$$;

CREATE TRIGGER lot_identity BEFORE UPDATE OF variant_id, manufacturer, code ON lot
FOR EACH ROW WHEN ((OLD.variant_id, OLD.manufacturer, OLD.code)
    IS DISTINCT FROM (NEW.variant_id, NEW.manufacturer, NEW.code))
EXECUTE FUNCTION keep_lot_identity();

-- M3 records changes to the breakdown. Never copy or replay sale/delivery history.
-- NULL before/after marks the creation/removal of a balance, including stopping tracking.
CREATE FUNCTION log_lot_movement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF (OLD.warehouse_id, OLD.product_id, OLD.lot_id)
            IS DISTINCT FROM (NEW.warehouse_id, NEW.product_id, NEW.lot_id) THEN
            RAISE EXCEPTION 'Cannot change the identity of a stock balance';
        END IF;
        IF OLD.quantity = NEW.quantity THEN RETURN NULL; END IF;
    END IF;
    -- Deleting a product closes its balances but preserves the warehouse journal.
    INSERT INTO lot_movement (warehouse_id, product_id, lot_id, quantity_before, quantity_after)
    SELECT w.location_id, COALESCE(NEW.product_id, OLD.product_id),
           COALESCE(NEW.lot_id, OLD.lot_id), OLD.quantity, NEW.quantity
    FROM warehouse w WHERE w.location_id = COALESCE(NEW.warehouse_id, OLD.warehouse_id);
    RETURN NULL;
END;
$$;

CREATE TRIGGER stock_balance_journal AFTER INSERT OR UPDATE OR DELETE ON stock_balance
FOR EACH ROW EXECUTE FUNCTION log_lot_movement();

-- The null LOT row is retained even after all pieces have been identified.
-- Its unique key is the retry guard, including for a counted zero.
CREATE FUNCTION backfill_stock(item uuid DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO warehouse (location_id)
    SELECT DISTINCT location_id FROM product
    WHERE (item IS NULL OR id = item) AND stock_quantity IS NOT NULL
    ON CONFLICT DO NOTHING;

    INSERT INTO stock_balance (id, warehouse_id, product_id, quantity)
    SELECT gen_random_uuid(), location_id, id, stock_quantity FROM product
    WHERE (item IS NULL OR id = item) AND stock_quantity IS NOT NULL
    ON CONFLICT (product_id, warehouse_id, lot_id) DO NOTHING;
END;
$$;

-- Product remains the single physical count for PF1, imports and the existing till.
-- Incoming pieces have no LOT. On an unidentified withdrawal we cannot guess
-- which lot was sold, so the remaining count needs fresh verification.
CREATE FUNCTION sync_product_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.stock_quantity IS NULL THEN
        DELETE FROM stock_balance WHERE product_id = NEW.id;
    ELSIF OLD.stock_quantity IS NULL THEN
        PERFORM backfill_stock(NEW.id);
    ELSIF NEW.stock_quantity < OLD.stock_quantity THEN
        DELETE FROM stock_balance WHERE product_id = NEW.id AND lot_id IS NOT NULL;
        UPDATE stock_balance SET quantity = NEW.stock_quantity
        WHERE product_id = NEW.id AND lot_id IS NULL;
    ELSIF NEW.stock_quantity > OLD.stock_quantity THEN
        UPDATE stock_balance SET quantity = quantity + (NEW.stock_quantity - OLD.stock_quantity)
        WHERE product_id = NEW.id AND lot_id IS NULL;
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER product_stock_open AFTER INSERT ON product
FOR EACH ROW WHEN (NEW.stock_quantity IS NOT NULL) EXECUTE FUNCTION sync_product_stock();
CREATE TRIGGER product_stock_change AFTER UPDATE OF stock_quantity ON product
FOR EACH ROW WHEN (NEW.stock_quantity IS DISTINCT FROM OLD.stock_quantity)
EXECUTE FUNCTION sync_product_stock();

-- A07 may detach a card or replace a PF1 variant. Do not carry its LOTs over.
CREATE FUNCTION review_offer_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM product WHERE id = OLD.legacy_product_id) THEN
        RETURN NULL;
    END IF;
    WITH removed AS (
        DELETE FROM stock_balance WHERE product_id = OLD.legacy_product_id AND lot_id IS NOT NULL
        RETURNING quantity
    )
    UPDATE stock_balance SET quantity = quantity + (SELECT sum(quantity) FROM removed)
    WHERE product_id = OLD.legacy_product_id AND lot_id IS NULL AND EXISTS (SELECT FROM removed);
    RETURN NULL;
END;
$$;

CREATE TRIGGER offer_stock_review AFTER UPDATE OF variant_id, seller_id ON seller_offer
FOR EACH ROW WHEN ((OLD.variant_id, OLD.seller_id) IS DISTINCT FROM (NEW.variant_id, NEW.seller_id))
EXECUTE FUNCTION review_offer_stock();
CREATE TRIGGER offer_stock_unlink AFTER DELETE ON seller_offer
FOR EACH ROW EXECUTE FUNCTION review_offer_stock();

-- A transfer touches two balances. Check the final split, not the intermediate sum.
CREATE FUNCTION check_stock_split() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    item uuid := COALESCE(NEW.product_id, OLD.product_id);
    physical integer;
BEGIN
    SELECT stock_quantity INTO physical FROM product WHERE id = item FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF EXISTS (
        SELECT FROM stock_balance b
        LEFT JOIN seller_offer o ON o.legacy_product_id = b.product_id
        LEFT JOIN lot l ON l.id = b.lot_id
        WHERE b.product_id = item AND b.lot_id IS NOT NULL
          AND l.variant_id IS DISTINCT FROM o.variant_id
    ) OR (SELECT sum(quantity) FROM stock_balance WHERE product_id = item) IS DISTINCT FROM physical
      OR (physical IS NOT NULL AND NOT EXISTS (
          SELECT FROM stock_balance WHERE product_id = item AND lot_id IS NULL
      )) THEN
        RAISE EXCEPTION 'Invalid LOT breakdown for product %', item;
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER stock_split AFTER INSERT OR UPDATE OR DELETE ON stock_balance
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_stock_split();

SELECT backfill_stock();

-- Pre-cutover reconciliation, before holds (A10) and country approval (A11).
-- Only identified pieces can be considered by later stages.
CREATE VIEW stock_review AS
SELECT p.id AS product_id, p.location_id, o.seller_id, o.variant_id, l.country,
       p.stock_quantity AS physical, pending.quantity AS pending_review,
       p.stock_quantity - pending.quantity AS identified,
       CASE WHEN p.stock_quantity IS NULL THEN 'untracked'
            WHEN pending.quantity > 0 THEN 'pending_review'
            ELSE 'counted' END AS status
FROM product p
JOIN location l ON l.id = p.location_id
LEFT JOIN seller_offer o ON o.legacy_product_id = p.id
LEFT JOIN stock_balance pending ON pending.product_id = p.id AND pending.lot_id IS NULL;

COMMIT;
