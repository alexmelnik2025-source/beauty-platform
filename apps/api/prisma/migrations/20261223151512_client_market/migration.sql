ALTER TABLE "country_settings"
    ADD COLUMN "address_fields" TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN "local_phone_pattern" TEXT;

UPDATE "country_settings"
SET "address_fields" = ARRAY['street', 'postalCode', 'city'],
    "local_phone_pattern" = '^[1-9][0-9]{8}$'
WHERE "country_code" = 'PL';

ALTER TABLE "country_settings" ALTER COLUMN "address_fields" DROP DEFAULT;

CREATE TABLE "client_market" (
    "person_id" UUID PRIMARY KEY REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "country" CHAR(2) NOT NULL REFERENCES "country"("iso2") ON DELETE RESTRICT ON UPDATE CASCADE,
    "street" TEXT,
    "postal_code" TEXT,
    "city" TEXT,
    "phone" TEXT,
    CHECK (num_nonnulls("street", "postal_code", "city", "phone") IN (0, 4))
);
