import { expect, test, type Page, type Locator } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, locale: 'pl-PL' });
const salon = {
  slug: 'studio',
  name: 'Studio',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  city: 'Warszawa',
  addressLine: 'Prosta 1',
  postalCode: '00-001',
  languages: [],
  todayHours: { date: '2026-12-01', intervals: [] },
  openingHours: [],
  photos: [],
  categories: [],
  services: [],
  staff: [],
};
const reply = (page: Page, path: string, json: unknown) =>
  page.route('**/v1/' + path, (r) => r.fulfill({ json }));
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
});
async function reach(row: Locator, scrollTarget = row) {
  await expect(async () => {
    await scrollTarget.scrollIntoViewIfNeeded({ timeout: 300 });
    await expect(row).toBeInViewport({ timeout: 300 });
  }).toPass({ intervals: [80], timeout: 25000 });
}
test('visit history and orders keep the last row reachable', async ({ page }) => {
  await session(page);
  const items = Array.from({ length: 300 }, (_, i) => {
    const date = new Date(Date.UTC(2025, 0, 300 - i)).toISOString().slice(0, 10);
    return {
      id: 'v' + i,
      date,
      time: '10:00',
      start: date + 'T09:00:00Z',
      end: date + 'T09:30:00Z',
      salon,
      status: 'completed',
      currency: 'PLN',
      timezone: salon.timezone,
      service: { id: 'cut', name: 'Wizyta ' + (i + 1), durationMinutes: 30, priceGrosze: 8000 },
      staff: { id: 'ola', displayName: 'Ola' },
      coupons: [],
      discountGrosze: 0,
    };
  });
  await reply(page, 'client/appointments?scope=past', { items });
  await reply(page, 'client/appointments/*/products', { reservations: [] });
  await reply(page, 'client/shop/orders', {
    orders: Array.from({ length: 100 }, (_, i) => ({
      id: 'o' + i,
      status: 'shipped',
      items: [{ name: 'Produkt ' + (i + 1), quantity: 1 }],
      currency: 'PLN',
      totalGrosze: 1200,
    })),
  });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await page.getByRole('tab', { name: visitCopy.pl.pastTab, exact: true }).click();
  const more = page.getByRole('button', { name: t.catalog.more, exact: true });
  await expect(page.getByText('Wizyta 1', { exact: true })).toBeVisible();
  for (let i = 20; i < 300; i += 20) {
    await reach(page.getByText('Wizyta ' + i, { exact: true }));
    await more.click();
  }
  await reach(page.getByText('Wizyta 300', { exact: true }));
  await expect(more).toHaveCount(0);
  await page.getByRole('tab', { name: visitCopy.pl.ordersTab, exact: true }).click();
  const order = (number: string) =>
    page.getByRole('button', { name: new RegExp(', Produkt ' + number + ' × 1, ') });
  await expect(order('1')).toBeVisible();
  const last = order('100');
  await expect(last).toHaveCount(0);
  // FlatList mounts orders in batches. Advance to the last mounted order on each
  // attempt, but only finish when the actual 100th order is in the viewport.
  await reach(last, order('\\d+').last());
});

async function session(page: Page) {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'tq'));
  await reply(page, 'client/me', { email: 'tq@example.test', locale: 'pl' });
  await reply(page, 'client/me/contact', { email: 'tq@example.test', name: null, phone: null });
  await reply(page, 'client/me/summary', {
    completed: 0,
    salons: 0,
    spent: [],
    firstVisitAt: null,
  });
  await reply(page, 'client/waitlist', { items: [] });
  await reply(page, 'client/appointments?scope=*', { items: [] });
}
test('bonus history opens, scrolls and collapses', async ({ page }) => {
  await session(page);
  const history = Array.from({ length: 200 }, (_, i) => ({
    id: String(i),
    type: 'earn',
    serviceName: 'Bonus ' + (i + 1),
    createdAt: '2026-12-01T10:00:00Z',
    points: 1,
  }));
  await reply(page, 'client/loyalty', {
    items: [
      {
        organization: { id: '1', name: salon.name },
        balance: 200,
        lifetimeEarned: 200,
        currency: 'PLN',
        enabled: true,
        coupons: [],
        history,
        bonuses: [],
        tier: null,
      },
    ],
  });
  await page.goto(app.url);
  await openClientTab(page, 'profile');
  await page.getByRole('tab', { name: t.bonuses.tab, exact: true }).click();
  await page.getByRole('button', { name: t.bonuses.showHistory }).click();
  const last = page.getByText(/Bonus 200$/);
  await last.waitFor();
  await reach(last);
  await page.getByRole('button', { name: t.bonuses.tab, exact: true }).click();
  await expect(last).toHaveCount(0);
});
test('500 salon reviews scroll to the last review', async ({ page }) => {
  const base = 'public/locations/studio';
  await reply(page, base, salon);
  await reply(page, base + '/free-today', { staffIds: [] });
  const items = Array.from({ length: 500 }, (_, i) => ({
    id: String(i),
    rating: 5,
    text: 'Opinia ' + (i + 1),
    createdAt: '2026-12-03T10:00:00Z',
    staffId: 'ola',
    staffName: 'Ola',
    serviceName: 'Cut',
    reply: null,
    repliedAt: null,
  }));
  await reply(page, base + '/reviews*', {
    enabled: true,
    count: 500,
    average: 5,
    stars: [0, 0, 0, 0, 500],
    staff: [],
    items,
    nextBefore: null,
  });
  await page.goto(app.url + '/pl/b/studio');
  await page.getByRole('tab', { name: t.salon.about, exact: true }).click();
  await expect(page.getByText('Opinia 1', { exact: true })).toBeVisible();
  const last = page.getByText('Opinia 500', { exact: true });
  await last.waitFor();
  await reach(last);
});
