import { expect, test } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { serveApp } from './mobile-app';

test.use({ isMobile: true, viewport: { width: 320, height: 820 } });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const person = {
  id: 'gb',
  email: 'anna@example.test',
  name: 'Anna',
  locale: 'pl',
  phone: '600100200',
};
const base = '**/v1/public/locations/gb';
const service = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Classic',
  durationMinutes: 30,
  priceGrosze: 7000,
  priceFromGrosze: 7000,
  priceToGrosze: 7000,
};
const salon = {
  slug: 'gb',
  name: 'Studio GB',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  city: 'Warszawa',
  addressLine: 'Prosta 1',
  openingHours: [],
  photos: [],
  categories: [],
  languages: [],
  services: [service],
  staff: [
    {
      id: 'ola',
      displayName: 'Ola',
      serviceIds: [service.id],
      prices: [],
      languages: [],
      specialties: [],
    },
  ],
};
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'gb'));
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await page.route('**/v1/client/me', (r) => r.fulfill({ json: person }));
  await page.route(base, (r) => r.fulfill({ json: salon }));
});

test('retrying contact reuses the successful delivery address read', async ({ page }) => {
  let contacts = 0;
  let histories = 0;
  await page.route(base + '/products', (r) =>
    r.fulfill({
      json: {
        currency: 'PLN',
        fulfillment: ['pickup_at_salon', 'shipping'],
        shippingPriceGrosze: 1500,
        products: [{ id: 'sku', name: 'Serum GB', priceGrosze: 4500, available: true }],
      },
    }),
  );
  await page.route('**/v1/client/shop/orders', (r) => {
    histories++;
    return r.fulfill({
      json: { orders: [{ street: 'Polna 2', city: 'Warszawa', postalCode: '00-001' }] },
    });
  });
  let disconnect!: () => void;
  const firstContact = new Promise<void>((resolve) => {
    disconnect = resolve;
  });
  await page.route('**/v1/client/me/contact', async (r) => {
    if (++contacts === 1) {
      await firstContact;
      return r.abort('connectionreset');
    }
    return r.fulfill({ json: person });
  });
  await page.goto(app.url + '/pl/b/gb');
  const button = (name: string | RegExp) =>
    page.getByRole('button', { name, exact: typeof name === 'string' });
  await button(t.shop.title).click();
  await button(/^Serum GB/).click();
  const history = page.waitForResponse('**/v1/client/shop/orders');
  await button(/Dostawa kurierem/).click();
  await (await history).finished();
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  disconnect();
  await button(t.retry).click();
  const street = page.getByRole('textbox', { name: t.shipping.street, exact: true });
  await expect(street).toHaveValue('Polna 2');
  await street.fill('Polna 3');
  await expect(street).toHaveValue('Polna 3');
  expect({ contacts, histories }).toEqual({ contacts: 2, histories: 1 });
});

test('an interrupted waitlist status read retries only the GET', async ({ page }) => {
  const entries: object[] = [];
  let reads = 0;
  await page.route(base + '/availability?*', (r) =>
    r.fulfill({ json: { slots: [], durationMinutes: 30 } }),
  );
  await page.route('**/v1/client/waitlist/locations/gb', (r) => {
    entries.push({ salon, staffId: null, status: 'waiting', ...r.request().postDataJSON() });
    return r.fulfill({ json: { alreadyWaiting: true } });
  });
  await page.route('**/v1/client/waitlist', (r) => {
    if (entries.length && ++reads === 1) return r.abort('connectionreset');
    return r.fulfill({ json: { items: entries } });
  });
  await page.goto(app.url + '/pl/b/gb?service=' + service.id);
  await page.getByRole('button', { name: t.waitlist.open }).click();
  const panel = page.getByRole('region', { name: t.waitlist.title });
  await panel.getByRole('textbox', { name: t.book.name }).fill('Anna');
  const day = panel.getByRole('button', { name: new RegExp('^' + t.waitlist.wait + ':') }).first();
  await day.click();
  await expect(panel.getByRole('alert')).toHaveText(t.error.network);
  expect(reads).toBe(1);
  await panel.getByRole('button', { name: t.retry }).click();
  await expect(day).toHaveAttribute('aria-pressed', 'true');
  await day.click();
  await expect(day).toHaveAttribute('aria-pressed', 'true');
  expect(entries).toHaveLength(1);
  expect(reads).toBe(2);
});
