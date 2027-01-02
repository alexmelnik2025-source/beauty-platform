-- Existing counts remain current until the next recount, when they too are archived.
CREATE TABLE "till_close_revision" (
    "close_id" UUID NOT NULL REFERENCES "till_close"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "closed_at" TIMESTAMPTZ(3) NOT NULL,
    "closed_by_user_id" UUID,
    "closed_by_name" TEXT NOT NULL,
    "counted_cash_grosze" INTEGER NOT NULL,
    "expected_cash_grosze" INTEGER NOT NULL,
    "note" TEXT,
    "non_cash_checked" BOOLEAN NOT NULL,
    "fiscal_total_grosze" INTEGER,
    "fiscal_services_grosze" INTEGER,
    "fiscal_products_grosze" INTEGER,
    PRIMARY KEY ("close_id", "closed_at")
);

ALTER TABLE "till_movement"
    ADD COLUMN "removed_at" TIMESTAMPTZ(3),
    ADD COLUMN "removed_by_user_id" UUID,
    ADD COLUMN "removed_by_name" TEXT,
    ADD CONSTRAINT "till_movement_removal_check" CHECK (
        num_nonnulls("removed_at", "removed_by_user_id", "removed_by_name") IN (0, 3)
    );
