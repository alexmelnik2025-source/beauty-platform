CREATE TABLE location_drink (
  id uuid PRIMARY KEY,
  location_id uuid NOT NULL REFERENCES location(id) ON DELETE CASCADE ON UPDATE CASCADE,
  name varchar(30) NOT NULL CHECK (length(trim(name)) > 0),
  position integer NOT NULL,
  legacy visit_drink,
  UNIQUE (location_id, legacy)
);
CREATE INDEX location_drink_location_id_position_idx ON location_drink(location_id, position);
ALTER TABLE photo ADD COLUMN drink_id uuid UNIQUE REFERENCES location_drink(id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE appointment ADD COLUMN wish_drink_id uuid REFERENCES location_drink(id) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD COLUMN wish_drink_name varchar(30);
ALTER TABLE customer ADD COLUMN wish_drink_id uuid REFERENCES location_drink(id) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD COLUMN wish_drink_name varchar(30);

INSERT INTO location_drink (id, location_id, name, position, legacy)
SELECT gen_random_uuid(), l.id, CASE d WHEN 'coffee' THEN 'Kawa' WHEN 'tea' THEN 'Herbata' WHEN 'water' THEN 'Woda' END,
       min(ord)::integer - 1, d
FROM location l CROSS JOIN LATERAL unnest(l.drinks) WITH ORDINALITY AS offered(d, ord)
WHERE d <> 'none' GROUP BY l.id, d;

UPDATE appointment a SET wish_drink_id = d.id, wish_drink_name = d.name
FROM location_drink d WHERE a.location_id = d.location_id AND a.wish_drink = d.legacy;
