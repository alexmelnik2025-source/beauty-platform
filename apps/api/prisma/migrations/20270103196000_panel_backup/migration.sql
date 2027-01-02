-- Only the completion time is visible to the API, never the dump or its path.
CREATE TABLE "backup_status" (
    "id" BOOLEAN NOT NULL DEFAULT true CHECK ("id"),
    "completed_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "backup_status_pkey" PRIMARY KEY ("id")
);
