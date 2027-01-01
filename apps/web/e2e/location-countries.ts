import { execFileSync } from 'node:child_process';
import type { Page } from '@playwright/test';

export const salonCountriesPath = '/v1/organizations/location-countries';
export const polishMarket = {
  country: 'PL',
  name: 'Polska',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  postalCodePattern: '^[0-9]{2}-[0-9]{3}$',
};
export function mockSalonCountries(page: Page) {
  return page.route('**' + salonCountriesPath, (route) => route.fulfill({ json: [polishMarket] }));
}

const settings = {
  TR: ['Türkiye', 'TRY', 'Europe/Istanbul'],
} as const;

// Only used by serial real-API tests, for a country outside the EU: the EU is published already.
function sql(statement: string) {
  const url = (process.env.DATABASE_URL ?? '').split('?')[0]!;
  if (!new URL(url).pathname.endsWith('_e2e')) throw new Error('Use an isolated e2e database');
  execFileSync('psql', [url, '-v', 'ON_ERROR_STOP=1', '-c', statement]);
}

export function enableTestMarket(code: keyof typeof settings) {
  const [name, currency, zone] = settings[code];
  sql(`INSERT INTO country (iso2,name) VALUES ('${code}','${name}') ON CONFLICT DO NOTHING;
 INSERT INTO country_settings(country_code,version,valid_from,market_enabled,currency,currency_precision,languages,default_language,timezone,phone_prefix,postal_code_pattern)
 VALUES ('${code}',20261220,now(),true,'${currency}',2,ARRAY['en'],'en','${zone}','+1','^.+$')`);
}

export function clearTestMarkets() {
  sql("DELETE FROM country_settings WHERE version=20261220 AND country_code='TR'");
}

/** As if the salon had opened there: one with prices cannot change its currency by itself. */
export function placeSalon(id: string, country: string, currency: string, zone: string) {
  sql(
    `UPDATE location SET country='${country}',currency='${currency}',timezone='${zone}' WHERE id='${id}'`,
  );
}
