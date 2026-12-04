ALTER TABLE photo
  ADD COLUMN position integer NOT NULL DEFAULT 0,
  ADD COLUMN service_id uuid REFERENCES service(id) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD COLUMN artist_id uuid REFERENCES staff_member(id) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD COLUMN example_service_id uuid REFERENCES service(id) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD COLUMN caption text;
CREATE UNIQUE INDEX photo_service_id_key ON photo(service_id);
CREATE INDEX photo_artist_id_idx ON photo(artist_id);
