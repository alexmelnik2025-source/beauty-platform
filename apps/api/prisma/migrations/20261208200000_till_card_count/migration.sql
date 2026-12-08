-- AU-C3 (owner 08.12.2026): the card terminal's total of a day, checked at «Zamknij kasę».
CREATE TABLE "till_card_count" (
    "location_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "counted_card_grosze" INTEGER NOT NULL,
    "counted_by_name" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "till_card_count_pkey" PRIMARY KEY ("location_id","date")
);

ALTER TABLE "till_card_count" ADD CONSTRAINT "till_card_count_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE;
