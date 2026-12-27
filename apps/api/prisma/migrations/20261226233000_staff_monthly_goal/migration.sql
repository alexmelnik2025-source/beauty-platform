-- «Мой анализ» (owner 26.12.2026): the goal a specialist sets for themselves. Additive only; a
-- table of its own, so that the goal never travels with the staff list everyone in the salon reads.
CREATE TABLE "staff_monthly_goal" (
    "staff_id" UUID NOT NULL,
    "amount_grosze" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_monthly_goal_pkey" PRIMARY KEY ("staff_id"),
    CONSTRAINT "staff_monthly_goal_amount" CHECK ("amount_grosze" BETWEEN 100 AND 1000000000)
);

ALTER TABLE "staff_monthly_goal" ADD CONSTRAINT "staff_monthly_goal_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "staff_member"("id") ON DELETE CASCADE ON UPDATE CASCADE;
