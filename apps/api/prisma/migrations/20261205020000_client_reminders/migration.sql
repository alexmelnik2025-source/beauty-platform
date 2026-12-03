-- Keep every salon's existing hour setting (including off) and all queued hour reminders.
ALTER TABLE location RENAME COLUMN reminder_hours_before TO visit_reminder_hours;
ALTER TABLE location ALTER COLUMN visit_reminder_hours SET DEFAULT 3,
                     ADD COLUMN reminder_days_before INTEGER NOT NULL DEFAULT 3;
ALTER TABLE appointment ADD COLUMN client_confirmed_at TIMESTAMPTZ(3);

-- Schedule a single stage for one visit, or refresh that stage across a salon after a settings
-- change. Both callers use the same local calendar and the same durable visit/time/stage key.
CREATE FUNCTION schedule_visit_reminders(salon uuid, visit uuid, stage text)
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
  END AS at) due
  WHERE (salon IS NULL OR l.id = salon) AND (visit IS NULL OR a.id = visit)
    AND a.status = 'confirmed' AND a.customer_id IS NOT NULL AND a.start_at > now() AND due.at > now()
  ON CONFLICT (dedupe_key) DO UPDATE SET status = 'pending', attempts = 0,
    next_attempt_at = EXCLUDED.next_attempt_at, last_error = NULL
  WHERE q.status = 'skipped';
$$;

SELECT schedule_visit_reminders(NULL, NULL, 'client_reminder_days');
