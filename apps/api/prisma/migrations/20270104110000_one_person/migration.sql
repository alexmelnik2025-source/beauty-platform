-- Only calendar capacity is shared. Existing visits and staff identities stay intact.
ALTER TABLE staff_member ADD COLUMN calendar_person_id uuid;
CREATE UNIQUE INDEX staff_member_calendar_person_id_location_id_key
    ON staff_member(calendar_person_id, location_id);

-- Only instants, never customer data, prices or reasons. The caller supplies the
-- clock for holds so that a slot search can use the same instant throughout.
CREATE VIEW staff_busy_interval AS
    SELECT staff_id, start_at, blocked_until AS end_at,
           CASE WHEN status = 'held' THEN hold_expires_at END AS expires_at
    FROM appointment
    WHERE status IN ('confirmed', 'completed') OR (status = 'held' AND hold_expires_at IS NOT NULL)
    UNION ALL
    SELECT staff_id, starts_at, ends_at, NULL FROM time_off
    UNION ALL
    SELECT staff_id, start_at, end_at, NULL FROM time_block
    WHERE deleted_at IS NULL AND staff_id IS NOT NULL
    UNION ALL
    SELECT s.id, b.start_at, b.end_at, NULL
    FROM time_block b JOIN staff_member s ON s.location_id = b.location_id
    WHERE b.deleted_at IS NULL AND b.staff_id IS NULL;

CREATE VIEW linked_busy_interval AS
    SELECT s.id AS staff_id, s.location_id, busy.start_at, busy.end_at, busy.expires_at
    FROM staff_member s
    JOIN staff_member other ON other.calendar_person_id = s.calendar_person_id
                           AND other.location_id <> s.location_id
    JOIN location here ON here.id = s.location_id
    JOIN location there ON there.id = other.location_id AND there.organization_id = here.organization_id
    JOIN staff_busy_interval busy ON busy.staff_id = other.id;
