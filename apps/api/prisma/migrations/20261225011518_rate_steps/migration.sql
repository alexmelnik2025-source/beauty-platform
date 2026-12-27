-- Private compensation data, separate from the public staff catalogue.
CREATE SCHEMA payroll;

CREATE TABLE payroll.staff_rate_step (
    staff_id UUID NOT NULL REFERENCES staff_member(id) ON DELETE CASCADE ON UPDATE CASCADE,
    from_month CHAR(7) NOT NULL CHECK (from_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    from_grosze INTEGER NOT NULL CHECK (from_grosze >= 0),
    permille INTEGER CHECK (permille BETWEEN 0 AND 1000),
    whole_month BOOLEAN NOT NULL,
    PRIMARY KEY (staff_id, from_month, from_grosze),
    CHECK (from_grosze = 0 OR permille IS NOT NULL)
);
