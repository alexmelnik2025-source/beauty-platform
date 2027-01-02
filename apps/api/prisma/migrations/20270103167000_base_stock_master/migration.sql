-- N67 "Kto liczy towar". 'base' is what happened until now: the salon follows the count of Base.
CREATE TYPE "base_stock_master" AS ENUM ('base', 'vibni');
ALTER TABLE "shop_integration" ADD COLUMN "stock_master" "base_stock_master" NOT NULL DEFAULT 'base';

-- "change": what Base has to add when a person chose the salon's count; null = the movement's own.
-- "settled": closed by such a choice, neither sent nor found in Base.
ALTER TABLE "base_stock_outbox"
  ADD COLUMN "change" INTEGER,
  ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "settled" BOOLEAN NOT NULL DEFAULT false;
UPDATE "base_stock_outbox" SET "attempts" = 1 WHERE "attempted_at" IS NOT NULL;

-- "Nie zgadza się": how many pieces more (or fewer) the salon has than the last count of Base and
-- the movements Base does not know yet say. A row exists only until the counts agree.
CREATE TABLE "base_stock_gap" (
    "product_id" UUID PRIMARY KEY REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "integration_id" UUID NOT NULL REFERENCES "shop_integration"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "gap" INTEGER NOT NULL CHECK ("gap" <> 0),
    "remote" INTEGER NOT NULL,
    "checked_at" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "base_stock_gap_integration_id_idx" ON "base_stock_gap"("integration_id");
