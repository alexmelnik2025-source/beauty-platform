CREATE TABLE "market_favorite" (
    "person_id" UUID NOT NULL REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "product_key" VARCHAR(44) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("person_id", "product_key")
);

CREATE TABLE "market_favorite_import" (
    "person_id" UUID NOT NULL REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "import_id" UUID NOT NULL,
    PRIMARY KEY ("person_id", "import_id")
);
