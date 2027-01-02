-- The night starting at 21:00 belongs to the preceding 20:00 in the salon.
-- Work in local dates so a clock change during the night cannot shift that hour.
CREATE FUNCTION visit_reminder_time(planned timestamptz, tz text)
RETURNS timestamptz LANGUAGE sql STABLE STRICT AS $$
  SELECT CASE
    WHEN wall::time < time '08:00' THEN (wall::date - 1 + time '20:00') AT TIME ZONE tz
    WHEN wall::time >= time '21:00' THEN (wall::date + time '20:00') AT TIME ZONE tz
    ELSE planned
  END
  FROM (SELECT planned AT TIME ZONE tz AS wall) local_time;
$$;

-- Check the adjusted time against now() so a late booking cannot queue a night delivery.
CREATE OR REPLACE FUNCTION schedule_visit_reminders(salon uuid, visit uuid, stage text)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO notification_outbox AS q (id, type, payload, next_attempt_at, dedupe_key)
  SELECT gen_random_uuid(), stage,
         jsonb_build_object('appointmentId', a.id, 'version', a.version, 'startAt', stamp.ms),
         due.at, stage || ':' || a.id || ':at:' || stamp.ms
  FROM appointment a JOIN location l ON l.id = a.location_id
  CROSS JOIN LATERAL (SELECT (extract(epoch FROM a.start_at) * 1000)::bigint AS ms) stamp
  CROSS JOIN LATERAL (SELECT CASE
    WHEN stage = 'client_reminder_days' AND l.reminder_days_before > 0
      THEN ((a.start_at AT TIME ZONE l.timezone) - make_interval(days => l.reminder_days_before)) AT TIME ZONE l.timezone
    WHEN stage = 'client_reminder' AND l.visit_reminder_hours >= 24
      THEN a.start_at - make_interval(hours => l.visit_reminder_hours)
    WHEN stage = 'client_reminder' AND l.visit_reminder_hours > 0
      THEN greatest(a.start_at - make_interval(hours => l.visit_reminder_hours),
                    date_trunc('day', a.start_at, l.timezone))
  END AS at) planned
  CROSS JOIN LATERAL (SELECT visit_reminder_time(planned.at, l.timezone) AS at) due
  WHERE (salon IS NULL OR l.id = salon) AND (visit IS NULL OR a.id = visit)
    AND a.status = 'confirmed' AND a.customer_id IS NOT NULL AND a.start_at > now() AND due.at > now()
  ON CONFLICT (dedupe_key) DO UPDATE SET status = 'pending', attempts = 0,
    next_attempt_at = EXCLUDED.next_attempt_at, last_error = NULL
  WHERE q.status = 'skipped';
$$;

-- Move existing, unattempted reminders too. Leave retries and delivery keys intact.
UPDATE notification_outbox q
SET next_attempt_at = visit_reminder_time(q.next_attempt_at, l.timezone)
FROM appointment a JOIN location l ON l.id = a.location_id
WHERE q.type IN ('client_reminder', 'client_reminder_days')
  AND q.status = 'pending' AND q.attempts = 0 AND q.next_attempt_at > now()
  AND q.payload->>'appointmentId' = a.id::text
  AND visit_reminder_time(q.next_attempt_at, l.timezone) < q.next_attempt_at;
