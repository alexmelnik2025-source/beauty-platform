-- What the owner says about VAT, by the salon-local day it applies from. No row = never answered.
CREATE TABLE "vat_setting" (
    "location_id" UUID NOT NULL,
    "from_date" DATE NOT NULL,
    "vat_payer" BOOLEAN NOT NULL,
    "service_vat_permille" INTEGER,
    "product_vat_permille" INTEGER,
    "service_commission_net" BOOLEAN NOT NULL DEFAULT false,
    "product_commission_net" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vat_setting_pkey" PRIMARY KEY ("location_id", "from_date"),
    CONSTRAINT "vat_setting_rates" CHECK (
        "service_vat_permille" BETWEEN 0 AND 1000
        AND "product_vat_permille" BETWEEN 0 AND 1000
    ),
    CONSTRAINT "vat_setting_payer" CHECK (
        NOT "vat_payer"
        OR ("service_vat_permille" IS NOT NULL AND "product_vat_permille" IS NOT NULL)
    )
);

ALTER TABLE "vat_setting" ADD CONSTRAINT "vat_setting_location_id_fkey"
    FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE;
