import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { expectFits } from './app-audit-client-fixture';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });

const t = DICTIONARIES.pl;
const base = '**/v1/client/appointments';
const empty = { currency: 'PLN', canChange: true, totalGrosze: 0, reservations: [], available: [] };
const product = {
  id: 'oil',
  name: 'Olejek IntensywnieRegenerującyDoWłosów',
  priceGrosze: 4900,
  available: true,
};
const catalog = { ...empty, available: [product] };

test.beforeEach(async ({ page }) => {
  const visits = ['Anna', 'Ewa'].map((name, i) => {
    const start = new Date(Date.now() + (7 + i) * 86400000).toISOString();
    return {
      id: name,
      status: 'confirmed',
      start,
      date: start.slice(0, 10),
      time: '10:00',
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      salon: { name, slug: name.toLowerCase(), city: 'Warszawa', addressLine: '' },
      service: { id: 'cut', name: 'Cięcie', durationMinutes: 30, priceGrosze: 7000 },
      staff: { id: 'ola', displayName: 'Ola' },
      coupons: [],
      discountGrosze: 0,
    };
  });
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ag'));
  await page.route('**/v1/**', (r) =>
    r.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } }),
  );
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ json: { email: 'ag@example.test', locale: 'pl' } }),
  );
  await page.route('**/v1/client/me/summary', (r) => r.fulfill({ json: { completed: 0 } }));
  await page.route('**/v1/client/waitlist', (r) => r.fulfill({ json: { items: [] } }));
  await page.route(base + '?scope=upcoming', (r) => r.fulfill({ json: { items: visits } }));
  await page.route(base + '?scope=past', (r) => r.fulfill({ json: { items: [] } }));
  for (const visit of visits)
    await page.route(base + '/' + visit.id, (r) => r.fulfill({ json: visit }));
  await page.goto(app.url);
  await openClientTab(page, 'visits');
});

test('an incomplete list can be retried and an empty list hides the card', async ({ page }) => {
  let reads = 0;
  await page.route(base + '/Anna/products', (r) =>
    r.fulfill({ json: ++reads === 1 ? { ...empty, reservations: null } : empty }),
  );
  await page.getByRole('button', { name: /Cięcie, Anna/ }).click();
  const region = page.getByRole('region', { name: t.visitProducts.title });
  const retry = page.waitForResponse(base + '/Anna/products');
  await region.getByRole('button', { name: t.retry }).click();
  await (await retry).finished();
  expect(reads).toBe(2);
  await expect(region).toHaveCount(0);
  await expect(page.getByRole('button', { name: t.visit.back })).toBeVisible();
});

test('a late empty list cannot replace another visit or duplicate a reservation at 200%', async ({
  page,
}) => {
  const first = page.waitForRequest(base + '/Anna/products');
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(base + '/Anna/products', async (r) => {
    await pending;
    await r.fulfill({ json: empty });
  });
  let writes = 0;
  await page.route(base + '/Ewa/products', (r) => {
    const saved = {
      ...catalog,
      totalGrosze: 4900,
      reservations: [
        {
          ...product,
          productId: product.id,
          quantity: 1,
          status: 'reserved',
          unitPriceGrosze: 4900,
          totalGrosze: 4900,
        },
      ],
    };
    if (r.request().method() === 'GET') return r.fulfill({ json: writes ? saved : catalog });
    writes++;
    // The reservation succeeded, but its response lacks the updated catalog.
    return r.fulfill({ json: { ...saved, available: null } });
  });
  await page.getByRole('button', { name: /Cięcie, Anna/ }).click();
  await first;
  await page.getByRole('button', { name: t.visit.back }).click();
  await page.getByRole('button', { name: /Cięcie, Ewa/ }).click();
  const card = page.getByTestId('visit-products');
  await expect(card).toBeVisible();
  const late = page.waitForResponse(base + '/Anna/products');
  release();
  await (await late).finished();
  const heading = card.getByRole('heading');
  const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await fontSize();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await fontSize()).toBeCloseTo(normal * 2, 1);
  const add = card.getByRole('button', { name: t.visitProducts.add });
  await expectFits(add);
  await add.click();
  const picker = page.getByTestId('visit-product-picker');
  await expectFits(picker.getByText(product.name, { exact: true }));
  const reserve = picker.getByRole('button', {
    name: t.visitProducts.reserve + ': ' + product.name,
  });
  await reserve.evaluate((el) => {
    (el as HTMLElement).click();
    (el as HTMLElement).click();
  });
  await expectFits(picker.getByText('1', { exact: true }));
  await picker.getByRole('button', { name: 'Gotowe' }).click();
  await expectFits(card.getByText(product.name, { exact: true }));
  await expectFits(
    card.getByRole('button', { name: t.visitProducts.giveBack + ': ' + product.name }),
  );
  await expectFits(card.getByText(/Razem za produkty: 49/));
  expect(writes).toBe(1);
});
