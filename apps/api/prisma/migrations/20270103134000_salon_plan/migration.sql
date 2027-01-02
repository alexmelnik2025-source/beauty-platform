-- N34: "Cele" — what the owner expects a specialist to bring on a full day. A specialist's own
-- monthly goal (staff_monthly_goal) stays separate. Nothing is set until the owner does it.
CREATE TABLE "salon_plan" (
  "location_id" UUID NOT NULL,
  "staff_sees_own" BOOLEAN NOT NULL DEFAULT false,
  "staff_sees_all" BOOLEAN NOT NULL DEFAULT false,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "salon_plan_pkey" PRIMARY KEY ("location_id"),
  CONSTRAINT "salon_plan_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Rows are only added: for a day counts the last one saved that had begun by then, so the days
-- before a change keep their target.
CREATE TABLE "salon_plan_rate" (
  "id" UUID NOT NULL,
  "location_id" UUID NOT NULL,
  "staff_id" UUID,
  "from_date" DATE NOT NULL,
  "amount_grosze" INTEGER,
  "full_day_minutes" INTEGER,
  "version" INTEGER NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "salon_plan_rate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "salon_plan_rate_amount_check" CHECK ("amount_grosze" >= 0),
  CONSTRAINT "salon_plan_rate_minutes_check" CHECK ("full_day_minutes" BETWEEN 60 AND 1440),
  CONSTRAINT "salon_plan_rate_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "salon_plan_rate_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "staff_member"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "salon_plan_rate_location_id_from_date_idx" ON "salon_plan_rate"("location_id", "from_date");
CREATE INDEX "salon_plan_rate_staff_id_idx" ON "salon_plan_rate"("staff_id");
