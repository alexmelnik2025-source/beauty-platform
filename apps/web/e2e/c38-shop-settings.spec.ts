import { test, expect, type Page } from '@playwright/test';

test.use({ timezoneId: 'UTC', viewport: { width: 320, height: 800 } });
const instant = '2026-07-15T12:34:00Z';

async function settings(page: Page, connected = true, disconnectOnProducts = false) {
  const salon = {
    id: 'salon',
    name: 'Salon',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    version: 7,
    shopFulfillment: ['pickup_at_salon', 'shipping'],
    shippingPriceGrosze: 1500,
    freeShippingFromGrosze: 6000,
  };
  const patches: unknown[] = [];
  await page.route('**/v1/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path.endsWith('/base/products')) {
      if (disconnectOnProducts) connected = false;
      return route.fulfill({
        json: {
          products: [
            {
              externalId: '1',
              name: 'Serum',
              priceGrosze: 1000,
              stock: 0,
              nameReviewPending: true,
            },
          ],
        },
      });
    }
    if (path.endsWith('/base') && req.method() === 'PUT')
      return route.fulfill({ status: 400, json: { error: { code: 'BASE_TOKEN_INVALID' } } });
    if (path.endsWith('/salon') && req.method() === 'PATCH') patches.push(req.postDataJSON());
    const data: Record<string, unknown> = {
      refresh: { accessToken: 'test' },
      me: {
        user: { name: 'Anna' },
        organizations: [{ id: 'org', name: 'Salon' }],
        email: 'manager@example.com',
        firstName: 'Anna',
        lastName: 'Test',
      },
      permissions: { me: { role: 'manager', access: 'manager', permissions: {} } },
      locations: [salon, { ...salon, id: 'other', name: 'Other' }],
      salon,
      other: { ...salon, id: 'other' },
      base: {
        connected,
        tokenHint: '1234',
        tokenReadable: true,
        inventoryId: connected ? '1' : null,
        orders: { enabled: false },
        syncEveryMinutes: 60,
        lastSyncAt: connected ? instant : null,
        importedProducts: 1,
      },
      stock: { master: 'base', sending: false, queue: [], waiting: 0, differences: [] },
      runs: {
        runs: [
          { id: '1', startedAt: instant, trigger: 'manual', checked: 1, changed: 0, missing: 0 },
        ],
      },
    };
    return route.fulfill({ json: data[path.split('/').pop()!] ?? {} });
  });
  await page.goto('/pl/app/shop/settings');
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  await expect(page.getByTestId('integration-base')).toBeVisible();
  return patches;
}

test('Base uses salon time for sync and history', async ({ page }) => {
  await settings(page);
  const card = page.getByTestId('integration-base');
  await card.locator('summary').last().click();
  await expect(card.getByText(/14:34/)).toHaveCount(2);
});

test('Base masks the token even after refusal', async ({ page }) => {
  await settings(page, false);
  const token = page.getByLabel('Token API z Base');
  await token.fill('invalid-example-token-1234');
  await token.press('Enter');
  await expect(page.locator('#base-token-error')).toBeVisible();
  await expect(token).toHaveAttribute('type', 'password');
});

test('N88 shows the pending Base name and zero stock in the product list', async ({ page }) => {
  await settings(page);
  await page.getByText('Wybierz produkty', { exact: true }).click();
  const picker = page.getByTestId('integration-picker');
  await expect(
    picker.getByRole('checkbox', { name: /Serum.*0 szt.*Nazwa w trakcie weryfikacji/ }),
  ).toBeVisible();
  await expect(picker).toContainText('Nazwa w trakcie weryfikacji');
});

test('disconnect during product loading removes the picker', async ({ page }) => {
  await settings(page, true, true);
  await page.getByText('Wybierz produkty', { exact: true }).click();
  await expect(page.getByLabel('Token API z Base')).toBeVisible();
  await expect(page.getByTestId('integration-picker')).toHaveCount(0);
});

test('shipping accepts decimal commas in both amounts', async ({ page }) => {
  const patches = await settings(page);
  const form = page.locator('form[aria-labelledby="shipping-title"]');
  const amounts = form.locator('input:not([type=checkbox])');
  for (const [index, value] of ['12,50', '99,90'].entries()) {
    await amounts.nth(index).fill('');
    await amounts.nth(index).pressSequentially(value);
  }
  await form.locator('button').click();
  await expect
    .poll(() => patches)
    .toEqual([
      expect.objectContaining({
        version: 7,
        shippingPriceGrosze: 1250,
        freeShippingFromGrosze: 9990,
      }),
    ]);
});

test('shipping flags invalid input without clearing free shipping', async ({ page }) => {
  const patches = await settings(page);
  const form = page.locator('form[aria-labelledby="shipping-title"]');
  const amounts = form.locator('input:not([type=checkbox])');
  await amounts.first().fill('');
  await amounts.last().fill('');
  await amounts.last().pressSequentially('abc');
  await form.locator('button').click();
  await expect(form.locator('[aria-invalid=true]')).toHaveCount(2);
  expect(patches).toEqual([]);
});

test('switching salons discards the previous Base token', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await settings(page, false);
  const token = page.getByLabel('Token API z Base');
  await token.fill('invalid-example-token-1234');
  await page
    .locator('select')
    .filter({ has: page.locator('option[value="other"]') })
    .first()
    .selectOption('other');
  await expect(token).toHaveValue('');
});

test('closing the picker during import keeps a late token refusal visible', async ({ page }) => {
  await settings(page);
  let finish!: () => void;
  const wait = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route('**/base/import', async (route) => {
    await wait;
    await route.fulfill({ status: 400, json: { error: { code: 'BASE_TOKEN_INVALID' } } });
  });
  const picker = page.getByTestId('integration-picker');
  await page.getByText('Wybierz produkty', { exact: true }).click();
  await picker.getByRole('checkbox').first().check();
  const request = page.waitForRequest('**/base/import');
  await picker.locator('button.btn:not(.btn--quiet)').click();
  await request;
  await picker.locator('button.btn--quiet').click();
  finish();
  await expect(page.getByTestId('integration-base').getByRole('alert')).toContainText(
    'Base nie przyjął tego tokenu',
  );
});

test('shipping keeps input on conflict and sends only pickup when disabling', async ({ page }) => {
  const patches = await settings(page);
  const form = page.locator('form[aria-labelledby="shipping-title"]');
  const price = form.locator('input:not([type=checkbox])').first();
  await price.fill('12.50');
  await page.route(
    '**/locations/salon',
    async (route) => {
      expect(route.request().postDataJSON()).toMatchObject({
        version: 7,
        shippingPriceGrosze: 1250,
      });
      await route.fulfill({ status: 409, json: { error: { code: 'CONFLICT' } } });
    },
    { times: 1 },
  );
  await form.locator('button').click();
  await expect(form.getByRole('alert')).toBeVisible();
  await expect(price).toHaveValue('12.50');
  await expect(form.getByRole('status')).toHaveCount(0);
  await form.getByRole('checkbox').uncheck();
  await form.locator('button').click();
  await expect.poll(() => patches).toEqual([{ version: 7, shopFulfillment: ['pickup_at_salon'] }]);
});

test('N93 sends every ticked Base id once, including rows beyond the visible 500', async ({
  page,
}) => {
  await settings(page);
  const card = page.getByTestId('integration-base');
  const products = Array.from({ length: 501 }, (_, i) => ({
    externalId: String(i + 1),
    name: `Serum ${i + 1}`,
    priceGrosze: 1000,
    stock: 1,
  }));
  await page.route('**/base/products', (route) => route.fulfill({ json: { products } }));
  const batches: { externalId: string; online: boolean }[][] = [];
  await page.route('**/base/import', (route) => {
    const { items } = route.request().postDataJSON();
    batches.push(items);
    return route.fulfill({
      json: { created: 0, updated: items.length - 1, skipped: [{}], photosAdded: 1 },
    });
  });
  await card.getByRole('button', { name: 'Wybierz produkty' }).click();
  await card.getByRole('searchbox').fill('Serum 501');
  await card.getByRole('button', { name: 'Zaznacz wszystkie z ceną' }).click();
  await card.getByLabel('też online w Sklepie').check();
  await card.getByRole('button', { name: 'Importuj zaznaczone (501)' }).click();
  await expect(card.getByRole('status')).toContainText('zaktualizowanych 498, pominiętych 3.');
  await expect(card.getByRole('status')).toContainText('Zdjęcia produktów pobrane z linków: 3.');
  expect(batches.map((batch) => batch.length)).toEqual([200, 200, 101]);
  expect(batches.flat()).toEqual(
    products.map(({ externalId }) => ({ externalId, online: externalId === '501' })),
  );
});
