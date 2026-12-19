CREATE TABLE "shift_reminder" (
    "location_id" UUID NOT NULL REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "staff_id" UUID NOT NULL REFERENCES "staff_member"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "date" DATE NOT NULL,
    "snoozed_until" TIMESTAMPTZ(3),
    "unlocked_at" TIMESTAMPTZ(3),
    "unlocked_by_user_id" UUID,
    PRIMARY KEY ("location_id", "date", "staff_id")
);
