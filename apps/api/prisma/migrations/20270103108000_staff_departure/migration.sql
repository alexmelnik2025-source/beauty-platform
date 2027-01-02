-- Distinguish a departure from temporarily disabling online booking.
ALTER TABLE "staff_member" ADD COLUMN "left_at" TIMESTAMPTZ(3);
