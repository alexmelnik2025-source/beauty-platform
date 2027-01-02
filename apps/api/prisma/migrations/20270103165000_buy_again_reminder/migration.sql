-- N65: "Kup ponownie" — the client can turn off the reminder about a product they buy regularly.
ALTER TABLE "person" ADD COLUMN "buy_again_reminders" BOOLEAN NOT NULL DEFAULT true;
