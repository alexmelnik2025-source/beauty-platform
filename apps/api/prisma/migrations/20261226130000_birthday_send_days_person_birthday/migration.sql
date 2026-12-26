-- Birthday gift (owner 26.12.2026): the salon chooses when it goes — 7 days before the birthday
-- or on it. Null = never chosen: the gift goes on the birthday, as before. Salons that already
-- send the gift keep "on the birthday" explicitly.
ALTER TABLE "location" ADD COLUMN "birthday_send_days_before" INTEGER;
ALTER TABLE "location" ADD CONSTRAINT "location_birthday_send_days_before"
  CHECK ("birthday_send_days_before" IN (0, 7));
UPDATE "location" SET "birthday_send_days_before" = 0 WHERE "birthday_enabled";

-- "Mój dzień urodzin": the birthday the client typed in the client app ("MM-DD", no year).
ALTER TABLE "person" ADD COLUMN "birthday" CHAR(5);
