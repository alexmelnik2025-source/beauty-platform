ALTER TABLE "waitlist_entry"
    ADD COLUMN "previous_notified_at" TIMESTAMPTZ(3),
    ADD COLUMN "notified_starts" TIMESTAMPTZ(3)[] DEFAULT ARRAY[]::TIMESTAMPTZ(3)[];

CREATE INDEX "waitlist_entry_email_notified_at_idx" ON "waitlist_entry" ("email", "notified_at");
CREATE INDEX "waitlist_entry_phone_notified_at_idx" ON "waitlist_entry" ("phone", "notified_at");
