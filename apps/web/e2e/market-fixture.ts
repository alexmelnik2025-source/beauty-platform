import type { Locale } from '../../mobile-client/src/api';
import { basketParts } from '../../mobile-client/src/locales/basketParts';
import { expect, type Page } from '@playwright/test';
import type { MarketBasket, MarketProfile } from '../../mobile-client/src/api';

export function mockClientMarket(page: Page, token: string) {
  return page.route('**/v1/client/market', (route) => {
    expect(route.request().method()).toBe('GET');
    expect(route.request().headers().authorization).toBe('Bearer ' + token);
    const json: MarketProfile = {
      selection: null,
      countries: [
        {
          country: 'PL',
          name: 'Polska',
          currency: 'PLN',
          currencyPrecision: 2,
          defaultLanguage: 'pl',
          phonePrefix: '+48',
          localPhonePattern: '^[1-9][0-9]{8}$',
          postalCodePattern: '^[0-9]{2}-[0-9]{3}$',
          addressFields: ['street', 'postalCode', 'city'],
        },
      ],
    };
    return route.fulfill({ json });
  });
}

/** Task A20L: the signed-in client's basket on the server, with nothing in it. */
export function mockEmptyBasket(page: Page) {
  const json: MarketBasket = {
    revision: 0,
    country: 'PL',
    currency: null,
    parts: [],
    unavailable: [],
    totalGrosze: 0,
    calculation: null,
  };
  return page.route('**/v1/client/market/basket', (route) => route.fulfill({ json }));
}

export async function recentMarketSalons(page: Page, ...salons: { slug: string; name: string }[]) {
  await page.addInitScript(
    (list) => localStorage.setItem('beauty.catalog.recent', JSON.stringify(list)),
    salons,
  );
}

export const salonStock = (products: object[]) => ({
  currency: 'PLN',
  fulfillment: ['pickup_at_salon'],
  products,
});

export async function openSalonProductFromMarket(
  page: Page,
  salon: string,
  shop: string,
  product: RegExp,
) {
  await page.getByRole('link', { name: salon, exact: true }).click();
  await page.getByRole('button', { name: shop, exact: true }).click();
  await page.getByRole('button', { name: product }).click();
}

export async function mockMarketSalon(page: Page, salon: { name: string; slug: string }) {
  const location = '**/v1/public/locations/' + salon.slug;
  await page.route('**/v1/public/locations?*', (route) =>
    route.fulfill({
      json: { items: [], total: 0, page: 1, pageCount: 1, specialtyCounts: {}, languageCounts: {} },
    }),
  );
  await page.route(location + '/reviews*', (route) =>
    route.fulfill({ json: { enabled: false, items: [], stars: [], staff: [], nextBefore: null } }),
  );
  await page.route(location + '/free-today', (route) => route.fulfill({ json: { staffIds: [] } }));
  await page.route(location, (route) =>
    route.fulfill({
      json: {
        ...salon,
        addressLine: 'Polna 2',
        city: 'Warszawa',
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        categories: [],
        languages: [],
        photos: [],
        todayHours: { date: '2026-12-04', intervals: [] },
        openingHours: [],
        services: [],
        staff: [],
      },
    }),
  );
}

export const cartSlot = { time: '10:15', pickupAt: '2027-01-12T09:15:00.000Z' };
export async function mockCartSchedule(page: Page, slug: string) {
  await page.route('**/v1/public/locations/' + slug + '/shop/pickups', (r) =>
    r.fulfill({
      json: {
        timezone: 'Europe/Warsaw',
        days: [{ date: '2027-01-12', slots: [cartSlot] }],
      },
    }),
  );
}
/** The line of the basket with the pickup time, before and after it is chosen. */
export function cartTime(page: Page, locale: Locale = 'pl') {
  const { when, pickup } = basketParts[locale];
  return page.getByRole('dialog').getByRole('button', {
    name: new RegExp('^(' + when.replace('?', '\\?') + '|' + pickup + '), '),
  });
}

export async function chooseCartSlot(page: Page, locale: Locale = 'pl') {
  const sheet = page.getByRole('dialog');
  await cartTime(page, locale).click();
  await sheet.getByRole('button', { name: /12/ }).click();
  await sheet.getByRole('button', { name: cartSlot.time, exact: true }).click();
}
