-- Like service steps, product rates start on the first day of a local month.
CREATE TABLE payroll.staff_product_rate (
    staff_id UUID NOT NULL REFERENCES staff_member(id) ON DELETE CASCADE ON UPDATE CASCADE,
    from_month CHAR(7) NOT NULL CHECK (from_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    permille INTEGER NOT NULL CHECK (permille BETWEEN 0 AND 1000),
    PRIMARY KEY (staff_id, from_month)
);

-- Preserve the exact rate previously used for every historical sale.
INSERT INTO payroll.staff_product_rate (staff_id, from_month, permille)
SELECT id, '0001-01', product_commission_permille FROM staff_member;
