ALTER TABLE "location" ADD COLUMN "controlled_accounting" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "till_close"
    ADD COLUMN "fiscal_total_grosze" INTEGER,
    ADD COLUMN "fiscal_services_grosze" INTEGER,
    ADD COLUMN "fiscal_products_grosze" INTEGER;

CREATE TABLE "shift_settlement" (
    "location_id" UUID NOT NULL REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "staff_id" UUID NOT NULL REFERENCES "staff_member"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "date" DATE NOT NULL,
    "settled_at" TIMESTAMPTZ(3) NOT NULL,
    "settled_by_user_id" UUID NOT NULL,
    "snapshot" TEXT NOT NULL,
    PRIMARY KEY ("location_id", "date", "staff_id")
);
