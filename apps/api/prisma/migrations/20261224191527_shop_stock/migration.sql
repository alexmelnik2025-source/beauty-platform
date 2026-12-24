-- A promotion masks the regular price without changing import ownership.
ALTER TABLE product ADD COLUMN price_after_promotion_grosze INTEGER
    CHECK (price_after_promotion_grosze >= 0);

-- Keep LOT identity and recalls global. Labels belong to the seller's offer
-- and survive reconciliation or the temporary absence of a stock balance.
CREATE TABLE offer_lot_label (
    product_id UUID NOT NULL REFERENCES seller_offer(legacy_product_id) ON DELETE CASCADE ON UPDATE CASCADE,
    seller_id UUID NOT NULL,
    lot_id UUID NOT NULL REFERENCES lot(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    expires_on DATE,
    pao_months INTEGER CHECK (pao_months BETWEEN 1 AND 120),
    revision INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (product_id, seller_id, lot_id),
    CHECK (expires_on IS NOT NULL OR pao_months IS NOT NULL)
);
