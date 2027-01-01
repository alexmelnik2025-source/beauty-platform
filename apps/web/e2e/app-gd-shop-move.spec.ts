import {
  openSalonProductFromMarket,
  mockMarketSalon,
  salonStock,
  publishSalonStock,
} from './market-fixture';
import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, locale: 'pl-PL' });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

test('a sellout during pickup updates the offer and the catalog on return', async ({ page }) => {
  const salon = {
    slug: 'gd',
    name: 'Salon pielęgnacji włosów i skóry',
    city: 'Warszawa',
    addressLine: 'Prosta 2',
  };
  const name = 'Profesjonalna intensywnie regenerująca maska do włosów';
  const visit = {
    id: 'visit',
    start: '2099-12-01T10:00:00Z',
    status: 'confirmed',
    timezone: 'Europe/Warsaw',
    salon,
    date: '2099-12-01',
    time: '11:00',
    currency: 'PLN',
    coupons: [],
    staff: { id: 'ola', displayName: 'Ola' },
    service: { id: 'cut', name: 'Cięcie', priceGrosze: 5000, durationMinutes: 30 },
  };
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'gd-test'));
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ json: { email: 'gd@example.test', locale: 'pl' } }),
  );
  await page.route('**/v1/client/me/summary', (r) => r.fulfill({ json: { completed: 0 } }));
  await page.route('**/v1/client/waitlist', (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/appointments?scope=*', (r) =>
    r.fulfill({ json: { items: [visit] } }),
  );
  const price = 99999999;
  await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/public/locations/' + salon.slug + '/products', (r) =>
    r.fulfill({ json: salonStock([{ id: 'mask-gd', name, available: true, priceGrosze: price }]) }),
  );
  await publishSalonStock(page, salon);
  let posts = 0;
  await page.route('**/v1/client/appointments/visit/products', (r) => {
    if (r.request().method() === 'GET')
      return r.fulfill({
        json: { reservations: [], available: [], currency: 'PLN', canChange: true, totalGrosze: 0 },
      });
    posts++;
    return r.fulfill({
      status: 409,
      json: { error: { code: 'OUT_OF_STOCK', message: 'Only 0 left' } },
    });
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.navigation.market, exact: true }).click();
  await enlargeText(page.getByRole('heading', { name: 'Market', exact: true }));
  const row = page.getByRole('button', { name: new RegExp('^' + name) });
  await expectFits(row.getByText(name, { exact: true }));
  await expectFits(row.getByText(/999/));
  await row.click();
  await mockMarketSalon(page, salon);
  await openSalonProductFromMarket(page, salon.name, new RegExp('^' + name));
  const reserve = page.getByRole('button', { name: /^Odbiorę przy wizycie/ });
  await expectFits(reserve);
  await reserve.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(page.getByRole('status')).toHaveText(pl.shop.soldOut);
  await expect(reserve).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Spróbuj ponownie/ })).toHaveCount(0);
  await page.getByRole('button', { name: pl.salon.back, exact: true }).click();
  await expect(row.getByText(pl.shop.soldOut)).toBeVisible();
  await row.click();
  await expect(page.getByRole('status')).toHaveText(pl.shop.soldOut);
  expect(posts).toBe(1);
});
