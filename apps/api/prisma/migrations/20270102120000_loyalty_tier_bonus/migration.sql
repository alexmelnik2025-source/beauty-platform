-- Owner 16.12.2026: a client tier may give more bonuses, ×1.0–×3.0 in steps of 0.1.
-- Kept in whole tenths: 10 = ×1, which is what every tier gives today.
ALTER TABLE "loyalty_tier" ADD COLUMN "bonus_tenths" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "loyalty_tier" ADD CONSTRAINT "loyalty_tier_bonus_tenths_range"
  CHECK ("bonus_tenths" BETWEEN 10 AND 30);
