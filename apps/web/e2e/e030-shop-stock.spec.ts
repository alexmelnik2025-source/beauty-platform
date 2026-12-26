import { expect, test, type Page, type Route } from '@playwright/test';
import { auditBase, installAuditSession } from './audit-business';

test.use({ viewport: { width: 320, height: 844 } });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
});
async function open(page: Page, path: string) {
  await page.goto('/pl/app/' + path);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
}
const stock = {
  version: 'v1',
  stockQuantity: 10,
  held: 0,
  free: 10,
  pending: 10,
  canAssign: true,
  priceGrosze: 1000,
  compareAtPriceGrosze: null,
  lots: [],
};
async function editor(page: Page, patch: (route: Route) => Promise<void>, read = () => stock) {
  await page.route('**' + auditBase + '/products', (route) =>
    route.fulfill({
      json: {
        products: [
          {
            id: 'p',
            name: 'Serum',
            active: true,
            priceGrosze: 1000,
            stockQuantity: read().stockQuantity,
            purchasePriceGrosze: null,
            supplier: null,
            barcode: null,
            lowStockAt: null,
          },
        ],
        sold30Days: [],
      },
    }),
  );
  await page.route('**' + auditBase + '/shop/stock/products/p', (route) =>
    route.request().method() === 'PATCH' ? patch(route) : route.fulfill({ json: read() }),
  );
  await open(page, 'shop');
  const row = page.getByTestId('shop-product-p');
  await row.locator('.shop-row').click();
  await row.getByText('Stan, partie i promocje').click();
  return async (value: string) => {
    if (!(await row.getByLabel('Kod LOT').isVisible())) {
      await row.getByText('Dodaj partię').click();
      await row.getByLabel('Producent').fill('Test');
      await row.getByLabel('Kod LOT').fill('A');
      await row.getByLabel(/Lub PAO/).fill('6');
    }
    await row.getByLabel('Liczba sztuk w partii').fill(value);
    await row.getByRole('button', { name: 'Zapisz', exact: true, disabled: false }).click();
  };
}
test('batch quantity must be an integer within the unassigned balance', async ({ page }) => {
  const amounts: number[] = [];
  const large = { ...stock, stockQuantity: 100000, pending: 100000, free: 100000 };
  const save = await editor(
    page,
    (route) => {
      amounts.push(route.request().postDataJSON().quantity);
      return route.fulfill({ json: { ...large, pending: 0, version: 'v2' } });
    },
    () => large,
  );
  for (const value of ['', '-1', '1,5', '100001']) {
    await save(value);
    await expect(page.getByLabel(/Liczba sztuk w partii/)).toHaveAttribute('aria-invalid', 'true');
  }
  expect(amounts).toEqual([]);
  await save('100000');
  await expect(page.getByText(/Bez partii 0$/)).toBeVisible();
  expect(amounts).toEqual([100000]);
});
test('a lost reply and an unchanged retry share a key, a different quantity starts another action', async ({
  page,
}) => {
  const keys: string[] = [];
  const save = await editor(page, (route) => {
    keys.push(route.request().headers()['idempotency-key'] ?? '');
    return route.abort();
  });
  for (const value of ['5', '5', '4']) {
    await save(value);
    await page.getByText('Spróbuj ponownie', { exact: true }).click();
  }
  expect(keys).toHaveLength(3);
  expect(keys[0]).toMatch(/^[a-zA-Z0-9_-]{8,100}$/);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[1]);
});
test('a cached retry response must not hide a later sale', async ({ page }) => {
  const saved = { ...stock, version: 'v2', pending: 5 };
  const sold = { ...saved, version: 'v3', stockQuantity: 9, free: 9, pending: 4 };
  let writes = 0;
  const save = await editor(
    page,
    (route) => {
      writes++;
      return writes === 1 ? route.abort() : route.fulfill({ json: saved });
    },
    () => (writes < 2 ? stock : sold),
  );
  await save('5');
  // The first read races the original write and still sees v1.
  await page.getByText('Spróbuj ponownie', { exact: true }).click();
  await save('5');
  await expect(page.getByText(/Na stanie 9 ·/)).toBeVisible();
  expect(writes).toBe(2);
});

test('a sale during editing shows the new stock and never resubmits the old count', async ({
  page,
}) => {
  let writes = 0;
  const save = await editor(
    page,
    (route) => {
      writes++;
      return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
    },
    () => (writes ? { ...stock, version: 'v2', stockQuantity: 9, free: 9, pending: 9 } : stock),
  );
  await save('5');
  await expect(page.getByText(/Stan magazynowy się zmienił/)).toBeVisible();
  await expect(page.getByText(/Na stanie 9 ·/)).toBeVisible();
  expect(writes).toBe(1);
});
for (const scenario of ['cancelled', 'handed', 'double click'] as const) {
  test('visit handover: ' + scenario, async ({ page }) => {
    let writes = 0;
    const id = '7a0c1d2e-0000-4000-8000-000000000003';
    await page.route(`**${auditBase}/appointments/${id}`, (route) =>
      route.fulfill({
        json: {
          id,
          version: 1,
          status: writes && scenario === 'cancelled' ? 'cancelled' : 'completed',
          source: 'online',
          date: '2027-01-04',
          time: '09:00',
          start: '2027-01-04T08:00:00.000Z',
          end: '2027-01-04T08:30:00.000Z',
          durationMinutes: 30,
          priceGrosze: 8000,
          discountGrosze: 0,
          tipGrosze: 0,
          paidAt: null,
          customer: null,
          coupons: [],
          tierDiscount: null,
          note: null,
          staff: { id: 'staff', displayName: 'Anna' },
          service: { id: 'cut', name: 'Strzyżenie' },
          wishes: {},
          history: [],
        },
      }),
    );
    const url = '**' + auditBase + '/appointments/' + id + '/reservations';
    const response = () => ({
      json: {
        toHandGrosze: writes ? 0 : 4500,
        reservations: [
          {
            id: 'p',
            name: 'Serum',
            productActive: true,
            quantity: 1,
            totalGrosze: 4500,
            status: writes && scenario !== 'cancelled' ? 'handed' : 'reserved',
          },
        ],
      },
    });
    await page.route(url, (route) => route.fulfill(response()));
    await page.route(url + '/p/hand-over', (route) => {
      writes++;
      return scenario === 'double click'
        ? route.fulfill(response())
        : route.fulfill({
            status: 409,
            json: { error: { code: scenario === 'cancelled' ? 'NOT_COMPLETED' : 'NOT_RESERVED' } },
          });
    });
    await open(page, 'calendar?date=2027-01-04&visit=' + id);
    const card = page.getByTestId('visit-to-hand');
    const give = card.getByRole('button', { name: /^Wydaj i dolicz/ });
    await expect(give).toBeVisible();
    expect(await give.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(320);
    if (scenario === 'double click') await give.dblclick();
    else await give.click();
    if (scenario === 'cancelled') await expect(card).toHaveCount(0);
    else await expect(card).toContainText('✓');
    expect(writes).toBe(1);
  });
}
