-- Automation, part 2 (owner 08.12.2026): till check, monthly summary and statements, the
-- «Umów nowy termin» e-mail after a no-show (off until the owner approves its words).
ALTER TABLE "staff_alert_settings" ADD COLUMN "till_difference_grosze" INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE "staff_alert_settings" ADD COLUMN "monthly_summary" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "staff_alert_settings" ADD COLUMN "master_statement" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "staff_alert_settings" ADD COLUMN "no_show_rebook_offer" BOOLEAN NOT NULL DEFAULT false;
