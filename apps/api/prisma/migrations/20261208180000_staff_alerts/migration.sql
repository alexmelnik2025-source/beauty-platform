-- Automation (owner 08.12.2026): alerts for the people of the salon — morning summary, unclosed
-- visits, Base sync failure, low stock, bookings waiting for approval. Each can be switched off.

-- One alert per recipient per day / event, even with several servers.
ALTER TABLE "notification" ADD COLUMN "dedupe_key" TEXT;
CREATE UNIQUE INDEX "notification_dedupe_key_key" ON "notification"("dedupe_key");

-- «Kończy się»: told once per running low.
ALTER TABLE "product" ADD COLUMN "low_stock_notified_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "staff_alert_settings" (
    "location_id" UUID NOT NULL,
    "morning_summary" BOOLEAN NOT NULL DEFAULT true,
    "unclosed_visits" BOOLEAN NOT NULL DEFAULT true,
    "sync_failure" BOOLEAN NOT NULL DEFAULT true,
    "low_stock" BOOLEAN NOT NULL DEFAULT true,
    "awaiting_approval" BOOLEAN NOT NULL DEFAULT true,
    "awaiting_approval_hours" INTEGER NOT NULL DEFAULT 2,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_alert_settings_pkey" PRIMARY KEY ("location_id")
);

-- AddForeignKey
ALTER TABLE "staff_alert_settings" ADD CONSTRAINT "staff_alert_settings_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE;
