import { expect, it } from 'vitest';
import { ClientApi, type MarketCountry, type MarketProfile } from '../src/api';
import { marketUnavailable } from '../src/clientMarket';
import { marketPrice } from '../src/shop';

const country: MarketCountry = {
  country: 'LV',
  name: 'Latvija',
  defaultLanguage: 'lv',
  currency: 'EUR',
  currencyPrecision: 2,
  addressFields: ['city', 'street', 'postalCode'],
  postalCodePattern: '^LV-[0-9]{4}$',
  phonePrefix: '+371',
  localPhonePattern: '^[0-9]{8}$',
};
const profile: MarketProfile = {
  selection: { country: 'LV', address: null },
  countries: [country],
};

it('formats minor units from settings and never changes the currency of an existing offer', () => {
  expect(marketPrice(1290, 'EUR', 'en', country)).toBe('12.90 €');
  expect(marketPrice(1290, 'EUR', 'uk', country)).toBe('12,90 €');
  expect(marketPrice(1290, 'EUR', 'en', { ...country, currencyPrecision: 3 })).toBe('1.290 €');
  expect(marketPrice(1290, 'PLN', 'en', country)).toContain('zł');
  expect(marketUnavailable(profile, country, 'EUR')).toBe(false);
  expect(marketUnavailable(profile, country, 'PLN')).toBe(true);
  expect(marketUnavailable({ ...profile, countries: [] }, undefined, 'EUR')).toBe(true);
});
it('only reads public settings without a session and writes the explicit choice to the signed-in profile', async () => {
  const requests: string[] = [];
  const api = new ClientApi(
    '',
    { get: async () => 'session', set: async () => {} },
    async (url, init) => {
      requests.push(init?.method + ' ' + url);
      const headers = init?.headers as Record<string, string>;
      if (url.endsWith('/countries')) {
        expect(headers.authorization).toBeUndefined();
        return Response.json({ ...profile, selection: null });
      }
      expect(headers.authorization).toBe('Bearer session');
      if (url.endsWith('/me')) return Response.json({ locale: 'en' });
      if (init?.method === 'PUT') expect(JSON.parse(String(init.body))).toEqual(profile.selection);
      return Response.json(profile);
    },
  );
  const signal = new AbortController().signal;
  expect((await api.marketProfile(signal)).selection).toBeNull();
  await expect(api.saveMarket(profile.selection!, signal)).rejects.toMatchObject({ status: 401 });
  await api.restore();
  await api.marketProfile(signal);
  await api.saveMarket(profile.selection!, signal);
  expect(requests).toEqual([
    'GET /v1/client/market/countries',
    'GET /v1/client/me',
    'GET /v1/client/market',
    'PUT /v1/client/market',
  ]);
});
