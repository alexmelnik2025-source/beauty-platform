-- Search alerts are looked for from what changed lately, not by walking every watched calendar.
CREATE INDEX "appointment_updated_at_idx" ON "appointment" ("updated_at");

CREATE INDEX "time_block_updated_at_idx" ON "time_block" ("updated_at");
