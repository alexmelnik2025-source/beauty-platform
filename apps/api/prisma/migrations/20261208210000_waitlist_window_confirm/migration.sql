-- Owner 08.12.2026: the waiting list with a time window and hold + confirm (no silent booking).

-- New salons hold a freed time 30 minutes for the first client on the list.
ALTER TABLE "location" ALTER COLUMN "waitlist_hold_minutes" SET DEFAULT 30;

ALTER TABLE "waitlist_entry"
  ADD COLUMN "signed_in" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "window_from" INTEGER,
  ADD COLUMN "window_to" INTEGER,
  ADD COLUMN "passed_starts" TIMESTAMPTZ(3)[] DEFAULT ARRAY[]::TIMESTAMPTZ(3)[],
  ADD COLUMN "offer_result" "waitlist_status";

-- Old automatic entries were made by signed-in clients only (task Q8).
UPDATE "waitlist_entry" SET "signed_in" = true WHERE "auto_book" = true;
