-- A server that takes a notification to push keeps it until this time, so no transaction is open
-- while the push service answers. The index finds what is due without reading the whole table.
ALTER TABLE "notification" ADD COLUMN "push_locked_until" TIMESTAMPTZ(3);

CREATE INDEX "notification_created_at_idx" ON "notification"("created_at");
