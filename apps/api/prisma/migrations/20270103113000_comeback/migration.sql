-- N13: "Pora wrócić" — the message after the client's usual break, and one advertising message
-- from a salon in 30 days. Everything is off until the salon switches it on itself.
ALTER TABLE "location"
  ADD COLUMN "comeback_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "comeback_habit" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "comeback_days" INTEGER NOT NULL DEFAULT 35,
  ADD COLUMN "marketing_from_hour" INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN "marketing_to_hour" INTEGER NOT NULL DEFAULT 19,
  ADD COLUMN "marketing_rules" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "location"
  ADD CONSTRAINT "location_comeback_days_check" CHECK ("comeback_days" = 0 OR "comeback_days" BETWEEN 7 AND 365),
  ADD CONSTRAINT "location_marketing_hours_check" CHECK ("marketing_from_hour" >= 0 AND "marketing_from_hour" < "marketing_to_hour" AND "marketing_to_hour" <= 24);

ALTER TABLE "customer"
  ADD COLUMN "last_marketing_at" TIMESTAMPTZ(3),
  ADD COLUMN "last_marketing_id" UUID;

-- The messages of the last 30 days count from the first day.
UPDATE "customer" c SET "last_marketing_at" = m.sent_at, "last_marketing_id" = m.id
FROM (
  SELECT DISTINCT ON (x.customer_id) x.customer_id, x.sent_at, x.id FROM (
    SELECT coalesce(a.customer_id::text, n.payload ->> 'customerId') AS customer_id, n.sent_at, n.id
    FROM "notification_outbox" n
    LEFT JOIN "appointment" a ON a.id::text = n.payload ->> 'appointmentId'
    WHERE n.type IN ('rebook_reminder', 'rebook_follow_up', 'customer_birthday', 'master_picks')
      AND n.status = 'sent' AND n.sent_at > now() - interval '30 days'
  ) x WHERE x.customer_id IS NOT NULL
  ORDER BY x.customer_id, x.sent_at DESC
) m
WHERE c.id::text = m.customer_id;
