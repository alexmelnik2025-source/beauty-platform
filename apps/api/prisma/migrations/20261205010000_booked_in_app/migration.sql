-- Owner's rule 30.11.2026: loyalty is earned only for visits confirmed by a client signed in to the
-- client app. The marker is set by the server (never from a request field); older visits keep
-- false — what the clients have already earned is not touched.

-- AlterTable
ALTER TABLE "appointment" ADD COLUMN     "booked_in_app" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "waitlist_entry" ADD COLUMN     "booked_in_app" BOOLEAN NOT NULL DEFAULT false;
