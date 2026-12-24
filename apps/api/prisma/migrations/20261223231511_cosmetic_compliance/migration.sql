-- CreateTable
CREATE TABLE "cosmetic_compliance" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "country_code" CHAR(2) NOT NULL,
    "settings_version" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "dossier" JSONB NOT NULL,
    "barcode" TEXT,
    "variant_label" TEXT,
    "card_updated_at" TIMESTAMPTZ(3) NOT NULL,
    "submitted_by" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "label_checked" BOOLEAN NOT NULL DEFAULT false,
    "valid_until" TIMESTAMPTZ(3),

    CONSTRAINT "cosmetic_compliance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lot_allocation" (
    "id" UUID NOT NULL,
    "compliance_id" UUID NOT NULL,
    "reservation_id" UUID,
    "order_item_id" UUID,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "lot_allocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cosmetic_compliance_product_id_seller_id_lot_id_country_cod_key" ON "cosmetic_compliance"("product_id", "seller_id", "lot_id", "country_code");

-- CreateIndex
CREATE INDEX "lot_allocation_compliance_id_idx" ON "lot_allocation"("compliance_id");

-- CreateIndex
CREATE UNIQUE INDEX "lot_allocation_reservation_id_compliance_id_key" ON "lot_allocation"("reservation_id", "compliance_id");

-- CreateIndex
CREATE UNIQUE INDEX "lot_allocation_order_item_id_compliance_id_key" ON "lot_allocation"("order_item_id", "compliance_id");

-- AddForeignKey
ALTER TABLE "cosmetic_compliance" ADD CONSTRAINT "cosmetic_compliance_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "seller_offer"("legacy_product_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cosmetic_compliance" ADD CONSTRAINT "cosmetic_compliance_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "lot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cosmetic_compliance" ADD CONSTRAINT "cosmetic_compliance_country_code_settings_version_fkey" FOREIGN KEY ("country_code", "settings_version") REFERENCES "country_settings"("country_code", "version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lot_allocation" ADD CONSTRAINT "lot_allocation_compliance_id_fkey" FOREIGN KEY ("compliance_id") REFERENCES "cosmetic_compliance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lot_allocation" ADD CONSTRAINT "lot_allocation_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "product_reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lot_allocation" ADD CONSTRAINT "lot_allocation_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "shop_order_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE cosmetic_compliance ADD CHECK (
    version > 0 AND
    CASE status
      WHEN 'pending' THEN reviewed_by IS NULL AND reviewed_at IS NULL AND NOT label_checked AND valid_until IS NULL
      WHEN 'approved' THEN reviewed_by IS NOT NULL AND reviewed_by <> submitted_by
        AND reviewed_at IS NOT NULL AND label_checked AND valid_until IS NOT NULL AND valid_until > reviewed_at
      WHEN 'rejected' THEN reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND NOT label_checked AND valid_until IS NULL
      ELSE false
    END
);

ALTER TABLE lot_allocation ADD CHECK (quantity > 0 AND num_nonnulls(reservation_id, order_item_id) = 1);
