-- CreateTable
CREATE TABLE "country" (
    "iso2" CHAR(2) NOT NULL CHECK ("iso2" ~ '^[A-Z]{2}$'),
    "name" TEXT NOT NULL,

    CONSTRAINT "country_pkey" PRIMARY KEY ("iso2")
);

-- CreateTable
CREATE TABLE "country_settings" (
    "country_code" CHAR(2) NOT NULL,
    "version" INTEGER NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "market_enabled" BOOLEAN NOT NULL DEFAULT false,
    "currency" CHAR(3) NOT NULL,
    "currency_precision" INTEGER NOT NULL,
    "languages" TEXT[] NOT NULL,
    "default_language" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "phone_prefix" TEXT NOT NULL,
    "postal_code_pattern" TEXT NOT NULL,

    CONSTRAINT "country_settings_pkey" PRIMARY KEY ("country_code", "version"),
    CHECK ("version" > 0),
    CHECK ("currency" ~ '^[A-Z]{3}$' AND "currency_precision" BETWEEN 0 AND 4),
    CHECK ("default_language" = ANY ("languages")),
    CHECK ("valid_to" IS NULL OR "valid_to" > "valid_from"),
    -- btree_gist is installed by the initial migration. Adjacent versions may share a boundary.
    CONSTRAINT "country_settings_no_overlap" EXCLUDE USING gist (
        "country_code" WITH =, tstzrange("valid_from", "valid_to", '[)') WITH &&
    )
);

-- AddForeignKey
ALTER TABLE "country_settings" ADD CONSTRAINT "country_settings_country_code_fkey" FOREIGN KEY ("country_code") REFERENCES "country"("iso2") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Country names in a local language. Only the first market has published settings.
INSERT INTO "country" ("iso2", "name") VALUES
    ('AT', 'Österreich'), ('BE', 'België'), ('BG', 'България'),
    ('CY', 'Κύπρος'), ('CZ', 'Česko'), ('DE', 'Deutschland'),
    ('DK', 'Danmark'), ('EE', 'Eesti'), ('ES', 'España'),
    ('FI', 'Suomi'), ('FR', 'France'), ('GR', 'Ελλάδα'),
    ('HR', 'Hrvatska'), ('HU', 'Magyarország'), ('IE', 'Ireland'),
    ('IT', 'Italia'), ('LT', 'Lietuva'), ('LU', 'Lëtzebuerg'),
    ('LV', 'Latvija'), ('MT', 'Malta'), ('NL', 'Nederland'),
    ('PL', 'Polska'), ('PT', 'Portugal'), ('RO', 'România'),
    ('SE', 'Sverige'), ('SI', 'Slovenija'), ('SK', 'Slovensko');

INSERT INTO "country_settings" (
    "country_code", "version", "valid_from", "market_enabled", "currency", "currency_precision",
    "languages", "default_language", "timezone", "phone_prefix", "postal_code_pattern"
) VALUES (
    'PL', 1, CURRENT_TIMESTAMP, true, 'PLN', 2,
    ARRAY['pl', 'en', 'uk', 'ru', 'tr', 'sq'], 'pl', 'Europe/Warsaw', '+48', '^[0-9]{2}-[0-9]{3}$'
);
