BEGIN;

-- Only the existing locations belong to the initial market. Preserve their original prices
-- and currency, including discrepancies surfaced by the platform review list.
ALTER TABLE "location" ADD COLUMN "country" CHAR(2);
UPDATE "location" SET "country" = 'PL' WHERE "country" IS NULL;
ALTER TABLE "location" ALTER COLUMN "country" SET NOT NULL;
ALTER TABLE "location" ADD CONSTRAINT "location_country_fkey"
    FOREIGN KEY ("country") REFERENCES "country"("iso2") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
