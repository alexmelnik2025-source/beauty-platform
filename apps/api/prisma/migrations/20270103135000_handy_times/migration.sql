-- "Najpierw wygodne": times that leave no useless gap are shown first. Off, as today, until chosen.
ALTER TABLE "location" ADD COLUMN "handy_times_first" BOOLEAN NOT NULL DEFAULT false;
