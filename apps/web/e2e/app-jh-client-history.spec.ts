import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const visits = Array.from({ length: 200 }, (_, i) => ({
  id: 'visit-' + i,
  locationId: 'loc',
  start: new Date(Date.UTC(2025, 0, 200 - i, 9)).toISOString(),
  status: 'completed',
  serviceName: 'Usługa ' + i,
  staffName: 'Anna',
}));
const purchases = visits.slice(0, 50).map((visit, i) => ({
  appointmentId: visit.id,
  start: visit.start,
  name: 'Produkt ' + i,
  quantity: 1,
  totalGrosze: 2500,
  currency: 'PLN',
}));
let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

test('long client history, purchases, coupons and note retry', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const customer = {
    id: 'jh',
    name: 'Ola JH',
    phone: null,
    email: null,
    locale: 'pl',
    version: 1,
    note: 'Pierwsza notatka',
    tags: [],
    marketingConsent: null,
    visits,
    summary: { completed: 200 },
    products: { purchases, totals: [{ currency: 'PLN', amountGrosze: 125000, quantity: 50 }] },
  };
  const path = '**/v1/organizations/org';
  const coupon = {
    id: 'coupon',
    status: 'active',
    code: 'JH50',
    name: 'Rabat',
    expiresAt: null,
    version: 1,
  };
  await page.route(path + '/customers?*', (route) => route.fulfill({ json: [customer] }));
  await page.route(path + '/loyalty/accounts/jh', (route) =>
    route.fulfill({
      json: {
        customer: { id: 'jh' },
        mode: 'points',
        balance: 12,
        lifetimeEarned: 20,
        coupons: [coupon],
        transactions: [],
      },
    }),
  );
  await page.route(path + '/loyalty/program', (route) =>
    route.fulfill({ json: { enabled: true } }),
  );
  await page.route(path + '/loyalty/rewards', (route) => route.fulfill({ json: [] }));
  let reads = 0;
  let writes = 0;
  await page.route(path + '/customers/jh', (route) => {
    if (route.request().method() === 'GET') {
      reads++;
      return route.fulfill({ json: customer });
    }
    const change = route.request().postDataJSON();
    expect(change).toEqual({ version: 1, note: 'Po zmianie', tags: [] });
    if (++writes === 1) return route.abort('internetdisconnected');
    customer.note = change.note;
    customer.version++;
    return route.fulfill({ json: customer });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto(app.url);
  await page.getByRole('tab', { name: t.clients.open, exact: true }).click();
  const open = button(t.clients.card + ': ' + customer.name);
  await expect(open).toBeVisible();
  // Measure from the actual click to the frame following the first committed history rows.
  const measurement = open.evaluate(
    (element) =>
      new Promise<number>((resolve) => {
        element.addEventListener(
          'click',
          () => {
            const start = performance.now();
            const observer = new MutationObserver(() => {
              if (!document.body.textContent?.includes('Usługa 0')) return;
              observer.disconnect();
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve(performance.now() - start)),
              );
            });
            observer.observe(document.body, { childList: true, subtree: true });
          },
          { once: true },
        );
      }),
  );
  await open.click();
  const elapsed = await measurement;
  const services = page.getByText(/^Usługa \d+ · Anna$/);
  const items = page.getByText(/^Produkt \d+$/);
  await test.info().attach('client-history-opening', {
    contentType: 'application/json',
    body: JSON.stringify({
      milliseconds: elapsed,
      visits: await services.count(),
      purchases: await items.count(),
    }),
  });

  await expect(services).toHaveCount(20);
  await expect(items).toHaveCount(20);
  const moreVisits = button(t.navigation.more + ': ' + t.clients.history);
  const moreProducts = button(
    t.navigation.more + ': ' + (await page.getByTestId('client-products').innerText()),
  );
  await moreVisits.scrollIntoViewIfNeeded();
  await moreVisits.click();
  const visit = page.getByRole('button', { name: / · Usługa 27 · Anna · / });
  await visit.click();
  await expect(visit).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText(/^Produkt 27 · /)).toBeVisible();
  await expect(items).toHaveCount(20);
  await moreProducts.click();
  await moreProducts.click();
  await expect(items).toHaveCount(50);
  await expect(moreProducts).toHaveCount(0);
  for (let count = 40; count < 200; count += 20) await moreVisits.click();
  await expect(services).toHaveCount(200);
  await expect(moreVisits).toHaveCount(0);
  await button(t.navigation.more).click();
  await expect(page.getByText('Rabat · JH50')).toBeVisible();
  await button(t.clients.edit).click();
  const note = page.getByRole('textbox', { name: t.clients.note, exact: true });
  await note.fill('Po zmianie');
  await button(t.clients.save).click();
  await expect(page.getByText(t.offline.title, { exact: true })).toBeVisible();
  await expect(note).toHaveValue('Po zmianie');
  await button(t.clients.save).click();
  await expect(page.getByText(t.clients.saved, { exact: true })).toBeVisible();
  expect(writes).toBe(2);
  expect(reads).toBe(1);
  await button(t.clients.back).click();
  await open.click();
  await expect(page.getByText('Po zmianie', { exact: true })).toBeVisible();
  await expect(services).toHaveCount(20);
  expect(reads).toBe(2);
});
