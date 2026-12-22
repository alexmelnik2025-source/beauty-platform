import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 700 }, isMobile: true });

const salon = {
  slug: 'dk',
  name: 'Studio DK',
  bookable: true,
  city: 'Warszawa',
  postalCode: '00-001',
  addressLine: 'Jasna 2',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  languages: [],
  todayHours: [],
  rating: null,
  distanceKm: null,
  priceFromGrosze: null,
  latitude: null,
  longitude: null,
};

for (const locale of ['pl', 'en'] as const) {
  test(`heart and catalog recover after disconnects (${locale})`, async ({ page }) => {
    const app = await serveApp('mobile-client');
    const t = DICTIONARIES[locale];
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    let saves = 0;
    let reads = 0;
    try {
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'test'));
      await page.route('**/v1/**', (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/v1/client/me')
          return route.fulfill({ json: { locale, email: 'dk@example.test' } });
        if (url.pathname === '/v1/client/favorites/dk') {
          if (route.request().method() === 'DELETE')
            return route.fulfill({ status: 401, json: {} });
          return ++saves === 1
            ? route.abort('internetdisconnected')
            : route.fulfill({ status: 204 });
        }
        if (url.pathname === '/v1/public/locations') {
          const next = url.searchParams.get('page') === '2';
          if (next && ++reads === 1) return route.abort('internetdisconnected');
          return route.fulfill({
            json: {
              items: next ? [{ ...salon, name: 'Studio Two', slug: 'two' }] : [salon],
              page: next ? 2 : 1,
              pageCount: 2,
              total: 2,
              languageCounts: {},
              specialtyCounts: {},
              openNowCount: 0,
            },
          });
        }
        return route.fulfill({ json: { items: [] } });
      });
      await page.goto(app.url);
      await button(t.favorites.add).click();
      await expect(page.getByText(t.error.network)).toBeVisible();
      await button(t.favorites.add).click();
      await expect(button(t.favorites.remove)).toBeEnabled();
      await expect(page.getByText(t.error.network)).toHaveCount(0);
      await button(t.favorites.remove).click();
      await expect(button(t.favorites.add)).toBeDisabled();
      await openClientTab(page, 'profile');
      await expect(button(t.signIn.sendCode)).toBeVisible();
      await openClientTab(page, 'home');
      await button(homeWords(locale).search).click();
      await button(t.catalog.more).click();
      await expect(page.getByText(t.error.network)).toBeVisible();

      await expect(
        page.getByText(salon.name, { exact: true }).filter({ visible: true }),
      ).toBeVisible();
      await button(t.retry).click();
      await expect(page.getByText('Studio Two', { exact: true })).toBeVisible();
      expect(reads).toBe(2);
    } finally {
      app.server.close();
    }
  });
}
