-- "Refer a friend" (owner 26.12.2026): a switch and two numbers per salon, a personal code per
-- client, and on the friend's visit the code used and the reward promised for it. Additive only.
CREATE TABLE "referral_settings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "friend_percent" INTEGER NOT NULL DEFAULT 15,
    "reward_grosze" INTEGER NOT NULL DEFAULT 2000,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "referral_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "referral_settings_friend_percent" CHECK ("friend_percent" BETWEEN 1 AND 100),
    CONSTRAINT "referral_settings_reward_grosze" CHECK ("reward_grosze" >= 1)
);

CREATE TABLE "referral_code" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "referral_code_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "appointment" ADD COLUMN     "referral_code_id" UUID,
ADD COLUMN     "referral_reward_grosze" INTEGER;

CREATE UNIQUE INDEX "referral_settings_organization_id_key" ON "referral_settings"("organization_id");
CREATE UNIQUE INDEX "referral_code_customer_id_key" ON "referral_code"("customer_id");
CREATE UNIQUE INDEX "referral_code_organization_id_code_key" ON "referral_code"("organization_id", "code");
CREATE INDEX "appointment_referral_code_id_idx" ON "appointment" ("referral_code_id")
  WHERE "referral_code_id" IS NOT NULL;

ALTER TABLE "referral_settings" ADD CONSTRAINT "referral_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "referral_code" ADD CONSTRAINT "referral_code_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "referral_code" ADD CONSTRAINT "referral_code_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_referral_code_id_fkey" FOREIGN KEY ("referral_code_id") REFERENCES "referral_code"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The code on a visit is now a promo code of the salon or a client's personal code, never both.
-- Every visit saved so far satisfies the new rule (it has no referral columns set). The reward
-- stays on the visit when the personal code itself is deleted with its owner's data.
ALTER TABLE "appointment" DROP CONSTRAINT "appointment_promo_discount";
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_promo_discount" CHECK (
  (promo_code_id IS NULL AND referral_code_id IS NULL AND referral_reward_grosze IS NULL
      AND promo_code_text IS NULL AND promo_discount_grosze = 0)
  OR (num_nonnulls(promo_code_id, referral_reward_grosze) = 1
      AND (referral_code_id IS NULL OR referral_reward_grosze > 0)
      AND promo_code_text IS NOT NULL
      AND promo_discount_grosze > 0 AND promo_discount_grosze <= discount_grosze
      AND tier_discount_grosze = 0 AND happy_hour_percent IS NULL)
);
