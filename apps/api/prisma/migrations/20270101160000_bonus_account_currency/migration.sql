-- Owner 01.01.2027: bonuses are in the currency of the branch, so a client has one account per
-- currency. Every existing account gets the currency its bonuses had until now: zloty when any
-- branch of the company works in zloty, otherwise that of the oldest branch. No balance changes.
ALTER TABLE "loyalty_account" ADD COLUMN "currency" CHAR(3) NOT NULL DEFAULT 'PLN';

UPDATE "loyalty_account" a
SET "currency" = l."currency"
FROM "loyalty_program" p
JOIN LATERAL (
  SELECT "currency" FROM "location"
  WHERE "organization_id" = p."organization_id"
  ORDER BY ("currency" = 'PLN') DESC, "created_at", "id"
  LIMIT 1
) l ON true
WHERE p."id" = a."program_id" AND l."currency" <> a."currency";

CREATE UNIQUE INDEX "loyalty_account_program_id_customer_id_currency_key"
  ON "loyalty_account"("program_id", "customer_id", "currency");

-- Only the rule "one account per client" goes; the index above replaces it.
DROP INDEX "loyalty_account_program_id_customer_id_key";
