-- "Wallet" (owner 26.12.2026): the client account that keeps the voucher in the app. Null = in no
-- account. The code stays valid for whoever shows it. Additive only.
ALTER TABLE "gift_voucher" ADD COLUMN "person_id" UUID;

CREATE INDEX "gift_voucher_person_id_idx" ON "gift_voucher"("person_id");

-- A deleted account only lets go of the voucher: the salon still owes its balance.
ALTER TABLE "gift_voucher" ADD CONSTRAINT "gift_voucher_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The client types only the code; the salon is found by it.
CREATE INDEX "gift_voucher_code_idx" ON "gift_voucher"("code");
