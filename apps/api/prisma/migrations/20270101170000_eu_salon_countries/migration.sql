-- Owner 01.01.2027: a salon may open in any EU country; the Market for everybody stays in Poland.
-- Currencies as of 2027 (Croatia has had the euro since 2023, Bulgaria since 2026). Postal codes
-- are accepted the ways people write them: with or without the space, the dash or the country prefix.
-- A country that already has settings keeps them, so this can also run again.
INSERT INTO "country_settings" (
    "country_code", "version", "valid_from", "market_enabled", "currency", "currency_precision",
    "languages", "default_language", "timezone", "phone_prefix", "postal_code_pattern"
)
SELECT v.code, 1, CURRENT_TIMESTAMP, false, v.currency, 2,
    ARRAY['en', 'pl', 'uk', 'ru', 'tr', 'sq'], 'en', v.timezone, v.phone, v.postal
FROM (VALUES
    ('AT', 'EUR', 'Europe/Vienna', '+43', '^[1-9][0-9]{3}$'),
    ('BE', 'EUR', 'Europe/Brussels', '+32', '^[1-9][0-9]{3}$'),
    ('BG', 'EUR', 'Europe/Sofia', '+359', '^[1-9][0-9]{3}$'),
    ('CY', 'EUR', 'Asia/Nicosia', '+357', '^[1-9][0-9]{3}$'),
    ('CZ', 'CZK', 'Europe/Prague', '+420', '^[1-7][0-9]{2} ?[0-9]{2}$'),
    ('DE', 'EUR', 'Europe/Berlin', '+49', '^[0-9]{5}$'),
    ('DK', 'DKK', 'Europe/Copenhagen', '+45', '^[0-9]{4}$'),
    ('EE', 'EUR', 'Europe/Tallinn', '+372', '^[0-9]{5}$'),
    ('ES', 'EUR', 'Europe/Madrid', '+34', '^(0[1-9]|[1-4][0-9]|5[0-2])[0-9]{3}$'),
    ('FI', 'EUR', 'Europe/Helsinki', '+358', '^[0-9]{5}$'),
    ('FR', 'EUR', 'Europe/Paris', '+33', '^[0-9]{5}$'),
    ('GR', 'EUR', 'Europe/Athens', '+30', '^[1-8][0-9]{2} ?[0-9]{2}$'),
    ('HR', 'EUR', 'Europe/Zagreb', '+385', '^[1-5][0-9]{4}$'),
    ('HU', 'HUF', 'Europe/Budapest', '+36', '^[1-9][0-9]{3}$'),
    ('IE', 'EUR', 'Europe/Dublin', '+353', '^([AaC-Fc-fHhKkNnPpRrTtV-Yv-y][0-9]{2}|[Dd]6[Ww]) ?[0-9AaC-Fc-fHhKkNnPpRrTtV-Yv-y]{4}$'),
    ('IT', 'EUR', 'Europe/Rome', '+39', '^[0-9]{5}$'),
    ('LT', 'EUR', 'Europe/Vilnius', '+370', '^([Ll][Tt]-?)?[0-9]{5}$'),
    ('LU', 'EUR', 'Europe/Luxembourg', '+352', '^([Ll]-?)?[1-9][0-9]{3}$'),
    ('LV', 'EUR', 'Europe/Riga', '+371', '^([Ll][Vv]-?)?[1-5][0-9]{3}$'),
    ('MT', 'EUR', 'Europe/Malta', '+356', '^[A-Za-z]{3} ?[0-9]{4}$'),
    ('NL', 'EUR', 'Europe/Amsterdam', '+31', '^[1-9][0-9]{3} ?[A-Za-z]{2}$'),
    ('PT', 'EUR', 'Europe/Lisbon', '+351', '^[1-9][0-9]{3}-?[0-9]{3}$'),
    ('RO', 'RON', 'Europe/Bucharest', '+40', '^[0-9]{6}$'),
    ('SE', 'SEK', 'Europe/Stockholm', '+46', '^[1-9][0-9]{2} ?[0-9]{2}$'),
    ('SI', 'EUR', 'Europe/Ljubljana', '+386', '^[1-9][0-9]{3}$'),
    ('SK', 'EUR', 'Europe/Bratislava', '+421', '^[089][0-9]{2} ?[0-9]{2}$')
) AS v (code, currency, timezone, phone, postal)
WHERE NOT EXISTS (SELECT 1 FROM "country_settings" s WHERE s."country_code" = v.code);
