-- Owner 01.01.2027: the app is being prepared for salons in the USA. The Market stays closed there.
-- New York is only the suggested time zone: a salon chooses its own.
-- The two-letter state of a US address ("Austin, TX 78701"); null everywhere else.
ALTER TABLE "location" ADD COLUMN "state" CHAR(2);

INSERT INTO "country" ("iso2", "name") VALUES ('US', 'United States') ON CONFLICT DO NOTHING;

INSERT INTO "country_settings" (
    "country_code", "version", "valid_from", "market_enabled", "currency", "currency_precision",
    "languages", "default_language", "timezone", "phone_prefix", "postal_code_pattern"
)
SELECT 'US', 1, CURRENT_TIMESTAMP, false, 'USD', 2,
    ARRAY['en', 'es', 'pl', 'uk', 'ru', 'tr', 'sq'], 'en', 'America/New_York', '+1',
    '^[0-9]{5}(-[0-9]{4})?$'
WHERE NOT EXISTS (SELECT 1 FROM "country_settings" WHERE "country_code" = 'US');
