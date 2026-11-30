-- Access levels (owner's decision 28.11.2026): a staff member is a "Specjalista" (as before),
-- a "Specjalista Pro" (with sections switched on one by one) or "Recepcja".
CREATE TYPE "staff_access" AS ENUM ('specialist', 'specialist_pro', 'reception');

ALTER TABLE "membership" ADD COLUMN "staff_access" "staff_access" NOT NULL DEFAULT 'specialist';
