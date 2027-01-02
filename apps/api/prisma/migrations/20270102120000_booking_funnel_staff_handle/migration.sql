-- AlterTable
ALTER TABLE "staff_member" ADD COLUMN     "handle" VARCHAR(40),
ADD COLUMN     "old_handles" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "booking_attempt" (
    "id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "source" VARCHAR(3) NOT NULL,
    "returning" BOOLEAN,
    "steps" INTEGER NOT NULL DEFAULT 0,
    "time_lost" INTEGER NOT NULL DEFAULT 0,
    "hold_expired" INTEGER NOT NULL DEFAULT 0,
    "hold_id" UUID,
    "seconds" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_attempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_funnel_day" (
    "location_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "source" VARCHAR(3) NOT NULL,
    "audience" VARCHAR(9) NOT NULL,
    "salon_opened" INTEGER NOT NULL DEFAULT 0,
    "started" INTEGER NOT NULL DEFAULT 0,
    "times_shown" INTEGER NOT NULL DEFAULT 0,
    "no_times" INTEGER NOT NULL DEFAULT 0,
    "time_chosen" INTEGER NOT NULL DEFAULT 0,
    "details_opened" INTEGER NOT NULL DEFAULT 0,
    "code_sent" INTEGER NOT NULL DEFAULT 0,
    "code_right" INTEGER NOT NULL DEFAULT 0,
    "booked" INTEGER NOT NULL DEFAULT 0,
    "time_lost" INTEGER NOT NULL DEFAULT 0,
    "hold_expired" INTEGER NOT NULL DEFAULT 0,
    "booking_seconds" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "booking_funnel_day_pkey" PRIMARY KEY ("location_id","day","source","audience")
);

-- CreateIndex
CREATE UNIQUE INDEX "booking_attempt_hold_id_key" ON "booking_attempt"("hold_id");

-- CreateIndex
CREATE INDEX "booking_attempt_location_id_idx" ON "booking_attempt"("location_id");

-- CreateIndex
CREATE INDEX "booking_attempt_updated_at_idx" ON "booking_attempt"("updated_at");

-- CreateIndex
CREATE INDEX "booking_funnel_day_day_idx" ON "booking_funnel_day"("day");

-- CreateIndex
CREATE UNIQUE INDEX "staff_member_location_id_handle_key" ON "staff_member"("location_id", "handle");

-- AddForeignKey
ALTER TABLE "booking_attempt" ADD CONSTRAINT "booking_attempt_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_funnel_day" ADD CONSTRAINT "booking_funnel_day_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Every specialist gets the end of a link from their name ("Ян" -> "yan"), as src/organizations/slug.ts
-- writes it; the same name in one salon gets a number, and who was there first keeps the plain one.
CREATE FUNCTION pg_temp.latin(t text) RETURNS text LANGUAGE sql AS $$
  SELECT translate(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(t, 'є', 'ye'), 'ё', 'yo'), 'ж', 'zh'), 'ї', 'yi'), 'х', 'kh'), 'ц', 'ts'), 'ч', 'ch'), 'ш', 'sh'), 'щ', 'shch'), 'ю', 'yu'), 'я', 'ya'), 'θ', 'th'), 'χ', 'ch'), 'ψ', 'ps'), 'ß', 'ss'), 'æ', 'ae'), 'œ', 'oe'), 'þ', 'th'), 'ąćęłńóśźżабвгґдезиійклмнопрстуфыэαβγδεζηικλμνξοπρσςτυφωøđðıъь', 'acelnoszzabvhgdezyiyklmnoprstufyeavgdeziiklmnxoprsstyfooddi')
$$;

DO $$
DECLARE
  person record;
  base text;
  candidate text;
  n int;
BEGIN
  FOR person IN SELECT id, location_id, display_name FROM staff_member ORDER BY location_id, created_at, id LOOP
    base := pg_temp.latin(lower(person.display_name));
    base := pg_temp.latin(regexp_replace(normalize(base, NFKD), '[\u0300-\u036f]', '', 'g'));
    base := rtrim(left(ltrim(regexp_replace(base, '[^a-z0-9]+', '-', 'g'), '-'), 34), '-');
    IF base = '' THEN base := 'specialist'; END IF;
    candidate := base;
    n := 1;
    WHILE EXISTS (SELECT 1 FROM staff_member WHERE location_id = person.location_id AND handle = candidate) LOOP
      n := n + 1;
      candidate := base || '-' || n;
    END LOOP;
    UPDATE staff_member SET handle = candidate WHERE id = person.id;
  END LOOP;
END $$;
