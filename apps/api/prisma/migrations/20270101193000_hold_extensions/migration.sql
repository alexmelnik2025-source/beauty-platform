-- "2 minutes left. Extend?": how many times the client has extended the held time.
ALTER TABLE "appointment" ADD COLUMN "hold_extensions" INTEGER NOT NULL DEFAULT 0;
