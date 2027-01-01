-- Owner 01.01.2027: US salons add sales tax on top of their prices. The owner sets the two rates.
-- Rates are in thousandths of a percent: 8.875 % = 8875. One row per salon day it was changed on.
CREATE TABLE "sales_tax_setting" (
    "location_id" UUID NOT NULL,
    "from_date" DATE NOT NULL,
    "service_rate" INTEGER NOT NULL,
    "product_rate" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sales_tax_setting_pkey" PRIMARY KEY ("location_id", "from_date"),
    CONSTRAINT "sales_tax_setting_rates" CHECK ("service_rate" BETWEEN 0 AND 20000 AND "product_rate" BETWEEN 0 AND 20000),
    CONSTRAINT "sales_tax_setting_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- What was taken with the payment, and the rates it was counted with (null = not paid, or no such
-- tax in the country). Never a part of the price, the revenue or the commission.
ALTER TABLE "appointment"
    ADD COLUMN "service_tax_grosze" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "product_tax_grosze" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "service_tax_rate" INTEGER,
    ADD COLUMN "product_tax_rate" INTEGER;
ALTER TABLE "counter_sale"
    ADD COLUMN "product_tax_grosze" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "product_tax_rate" INTEGER;
-- Only an order collected at the salon; "total_grosze" stays the sum the client ordered for.
ALTER TABLE "shop_order"
    ADD COLUMN "product_tax_grosze" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "product_tax_rate" INTEGER;
