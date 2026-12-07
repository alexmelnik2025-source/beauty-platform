import { mockBookingAccount } from './booking-account';
import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const base = '**/v1/public/locations/studio-jd';
const service = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Strzyżenie',
  durationMinutes: 30,
  priceGrosze: 9000,
  priceFromGrosze: 9000,
  priceToGrosze: 9000,
};
const salon = {
  slug: 'studio-jd',
  name: 'Studio JD',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  services: [service],
  categories: [],
};
const staff = {
  id: 'jan',
  displayName: 'Jan',
  serviceIds: [service.id],
  prices: [],
  specialties: [],
  languages: [],
  reviewCount: 0,
  rating: null,
};
test.beforeEach(async ({ page, locale }) => {
  await mockBookingAccount(page, locale?.split('-')[0]);
});
test.use({ viewport: { width: 320, height: 700 }, isMobile: true, locale: 'pl-PL' });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

test('a service without specialists explains why booking stops', async ({ page }) => {
  let queries = 0;
  await page.route(base, (route) => route.fulfill({ json: { ...salon, staff: [] } }));
  await page.route(base + '/availability?*', (route) => {
    queries++;
    return route.fulfill({ json: { slots: [] } });
  });
  await page.goto(app.url + '/pl/b/studio-jd?service=' + service.id);
  await expect(page.getByText(t.book.noStaffForService)).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(t.book.anyMaster) })).toHaveCount(0);
  expect(queries).toBe(0);
});

test('retry keeps the specialist and distinguishes an empty calendar from a network error', async ({
  page,
}) => {
  await page.route(base, (route) => route.fulfill({ json: { ...salon, staff: [staff] } }));
  const queries: URLSearchParams[] = [];
  await page.route(base + '/availability?*', (route) => {
    queries.push(new URL(route.request().url()).searchParams);
    return queries.length === 1
      ? route.abort('connectionreset')
      : route.fulfill({ json: { slots: [] } });
  });
  await page.goto(app.url + '/pl/b/studio-jd?service=' + service.id);
  await expect(page.getByRole('alert')).toHaveText(t.error.network);
  await expect(page.getByText(t.book.noSlotsAtAll)).toHaveCount(0);
  await page.getByRole('button', { name: t.retry }).click();
  await expect(page.getByText(t.book.noSlotsAtAll)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(queries.map((q) => [q.get('serviceId'), q.get('staffId')])).toEqual([
    [service.id, staff.id],
    [service.id, staff.id],
  ]);
});
