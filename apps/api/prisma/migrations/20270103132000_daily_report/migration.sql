CREATE TABLE "daily_report_settings" (
    "location_id" UUID NOT NULL REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "membership_id" UUID NOT NULL REFERENCES "membership"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "granted" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "email" BOOLEAN NOT NULL DEFAULT false,
    "send_time" TEXT,
    "sections" TEXT[] NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY ("location_id", "membership_id")
);

CREATE INDEX "daily_report_settings_membership_id_idx" ON "daily_report_settings"("membership_id");
