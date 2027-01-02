import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { addressWords } from '../../mobile-client/src/locales/marketAddress';
import { usedLabels } from '../../mobile-client/src/screens/usedLabels';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { openClientTab } from './client-tabs';
import { mockClientMarket } from './market-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const t = DICTIONARIES.pl;
const words = addressWords.pl;
const rebook = { slug: 'studio', serviceId: 'cut', staffId: 'ola' };
const visits = ['completed', 'cancelled'].map((status) => ({
  id: status,
  status,
  start: '2026-01-03T09:00:00Z',
  date: '2026-01-03',
  time: '10:00',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  salon: { name: 'Studio', slug: 'studio', city: 'Warszawa', addressLine: '' },
  service: {
    id: 'cut',
    name: status === 'completed' ? 'Maska' : 'Cięcie',
    durationMinutes: 30,
    priceGrosze: 5000,
  },
  staff: { id: 'ola', displayName: 'Ola' },
  coupons: [],
  discountGrosze: 0,
  bookAgain: rebook,
}));
const oil = { id: 'oil', name: 'Olejek', available: true, priceGrosze: 1200 };
const products = {
  currency: 'PLN',
  canChange: false,
  reservations: [],
  available: [],
  totalGrosze: 0,
};

for (const width of [320, 390]) {
  test('address and visit products recover after a disconnect at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'en-client'));
    const base = '**/v1/client/';
    const appointments = base + 'appointments';
    const reply = (path: string, json: unknown) => page.route(path, (r) => r.fulfill({ json }));
    await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
    await reply(base + 'me', { email: 'en@example.test', locale: 'pl' });
    await reply(base + 'me/summary', { completed: 1, salons: 1, spent: [], firstVisitAt: null });
    await reply(appointments + '/completed/review', { canReview: false, review: null });
    await reply(appointments + '/*/photos', { items: [] });
    await reply(base + 'waitlist', { items: [] });
    await reply(appointments + '?scope=upcoming', { items: [] });
    await reply(appointments + '?scope=past', { items: visits });
    for (const visit of visits) await reply(appointments + '/' + visit.id, visit);
    await reply(appointments + '/completed/products', products);
    await mockClientMarket(page, 'en-client');
    await page.goto(app.url);
    await openClientTab(page, 'market');
    const panel = page.getByRole('tabpanel');
    const button = (name: string) => panel.getByRole('button', { name, exact: true });
    await button(words.choose).click();
    await button('Polska').click();
    await button(words.address).click();
    const input = (name: string) => panel.getByRole('textbox', { name, exact: true });
    await input(t.shipping.street).fill('Długa 5');
    await input(t.shipping.city).fill('Warszawa');
    await input(words.postalCode).fill('00-001');
    await input(t.book.phone).fill('501234567');
    await page.route(
      base + 'market',
      (r) => {
        expect(r.request().method()).toBe('PUT');
        return r.abort('connectionreset');
      },
      { times: 1 },
    );
    await button(words.save).click();
    await expect(panel.getByText(t.error.network, { exact: true })).toBeVisible();
    await expect(input(t.shipping.street)).toHaveValue('Długa 5');
    await expect(button(words.save)).toBeEnabled();

    await page.route(
      base + 'market',
      (r) =>
        r.fulfill({
          status: 400,
          json: {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Invalid address',
              details: [{ path: 'address.postalCode' }],
            },
          },
        }),
      { times: 1 },
    );
    await button(words.save).click();
    await expect(input(words.postalCode)).toHaveAttribute('aria-invalid', 'true');
    await expect(panel.getByText('! ' + words.invalidPostal, { exact: true })).toBeVisible();
    await expect(input(t.shipping.street)).toHaveValue('Długa 5');

    await openClientTab(page, 'visits');
    await page.getByRole('tab', { name: visitCopy.pl.pastTab }).click();
    for (const [name, path, json, label] of [
      [
        'Maska',
        'completed/products/used',
        { currency: 'PLN', products: [oil], nextVisit: null, rebook },
        usedLabels.pl.reserve + ': ' + oil.name,
      ],
      [
        'Cięcie',
        'cancelled/products',
        {
          ...products,
          reservations: [
            { ...oil, productId: oil.id, quantity: 1, status: 'reserved', totalGrosze: 1200 },
          ],
        },
        t.visitProducts.moveBook,
      ],
    ] as const) {
      const url = appointments + '/' + path;
      await reply(url, json);
      await page.route(url, (r) => r.abort('connectionreset'), { times: 1 });
      await page.getByRole('button', { name: new RegExp(name + ', Studio') }).click();
      await expect(panel.getByText(t.error.network, { exact: true })).toBeVisible();
      await page.getByRole('button', { name: t.retry, exact: true }).click();
      await expect(page.getByRole('button', { name: label, exact: true })).toBeEnabled();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      await page.getByRole('button', { name: t.visit.back, exact: true }).click();
    }
  });
}
