-- "Who settles the day" and "Count the cash" replace the two-way accounting mode.
CREATE TYPE "settlement_mode" AS ENUM ('managers', 'reminder', 'required');

ALTER TABLE "location"
    ADD COLUMN "settlement_mode" "settlement_mode" NOT NULL DEFAULT 'managers',
    ADD COLUMN "count_cash" BOOLEAN NOT NULL DEFAULT false;

-- Every salon keeps the behaviour it has now. controlled_accounting stays for the previous
-- release of the server and is kept in step by the new one.
UPDATE "location" SET "settlement_mode" = 'required', "count_cash" = true
WHERE "controlled_accounting";
