ALTER TABLE "waitlist_entry" ADD COLUMN "anonymized_at" TIMESTAMPTZ(3);

-- Keep the nightly scan independent of the growing archive of anonymous statistics.
CREATE INDEX "waitlist_entry_retention_idx" ON "waitlist_entry" ("date", "id")
    WHERE "anonymized_at" IS NULL;

CREATE INDEX "search_alert_date_id_idx" ON "search_alert" ("date", "id");

CREATE TABLE "search_alert_stat" (
    "date" DATE NOT NULL,
    "status" "search_alert_status" NOT NULL,
    "locale" "locale" NOT NULL,
    "notified" BOOLEAN NOT NULL,
    "count" INTEGER NOT NULL,
    CONSTRAINT "search_alert_stat_pkey" PRIMARY KEY ("date", "status", "locale", "notified")
);
