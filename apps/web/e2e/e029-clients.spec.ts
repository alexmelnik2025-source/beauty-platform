import { test, expect, type Page } from '@playwright/test';

test.use({ viewport: { width: 320, height: 800 } });
const client = {
  id: 'one',
  name: 'Anna Test',
  phone: '+48600100200',
  locale: 'en',
  version: 1,
  tags: [],
  visits: [],
  summary: {},
  products: { purchases: [], totals: [] },
};

async function open(page: Page, name = client.name) {
  const data: Record<string, unknown> = {
    refresh: { accessToken: 'test' },
    me: {
      user: { name: 'Owner' },
      organizations: [{ id: 'org', name: 'Salon' }],
      name: 'Owner',
      email: 'owner@example.org',
    },
    permissions: {
      me: {
        role: 'owner',
        permissions: { frontDesk: true, viewClientContacts: true, viewClientNotes: true },
      },
    },
    locations: [{ id: 'salon', name: 'Salon', timezone: 'Europe/Warsaw', currency: 'PLN' }],
    customers: [{ ...client, name }],
    one: { ...client, name },
    tags: { tags: [] },
    segments: {},
  };
  await page.route('**/v1/**', (route) => {
    const key = new URL(route.request().url()).pathname.split('/').pop()!;
    if (!(key in data) || (key === 'one' && !route.request().url().includes('/customers/')))
      return route.fulfill({ status: 404, json: {} });
    return route.fulfill({ json: data[key] });
  });
  await page.goto('/en/app/clients');
  await expect(page.locator('.list-row')).toBeVisible();
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  return data;
}

for (const duplicate of [false, true]) {
  test(
    'retry a lost creation after ' +
      (duplicate ? 'confirming a shared phone' : 'correcting the phone'),
    async ({ page }) => {
      await open(page);
      const keys: string[] = [];
      const creates = new Set<string>();
      await page.route('**/customers', (route) => {
        const req = route.request();
        if (req.method() !== 'POST') return route.fallback();
        const key = req.headers()['idempotency-key'] ?? '';
        keys.push(key);
        if (keys.length === 1)
          return route.fulfill({ status: 409, json: { error: { code: 'CUSTOMER_PHONE_EXISTS' } } });
        const { phone, allowDuplicatePhone } = req.postDataJSON();
        if (phone === client.phone && !allowDuplicatePhone)
          return route.fulfill({ status: 409, json: { error: { code: 'CUSTOMER_PHONE_EXISTS' } } });
        creates.add(key || String(keys.length));
        if (keys.length === 2) return route.abort();
        return route.fulfill({ json: client });
      });
      await page.getByText('+ Add a client').click();
      await page.locator('input[name=name]').fill('Anna');
      await page.locator('input[type=tel]').fill(client.phone);
      const save = page.getByRole('button', { name: 'Save', exact: true });
      await save.click();
      const anyway = page.getByText('Add anyway', { exact: true });
      await expect(anyway).toBeVisible();
      if (duplicate) await anyway.click();
      else {
        await page.locator('input[type=tel]').fill('+48600100201');
        await save.click();
      }
      await expect(save).toBeEnabled();
      await save.click();
      await expect.poll(() => keys.length).toBe(3);
      expect(creates.size).toBe(1);
      expect(keys[0]).toBeTruthy();
      expect(keys[1]).not.toBe(keys[0]);
      expect(keys[2]).toBe(keys[1]);
      await expect(page.getByRole('dialog')).toHaveCount(0);
    },
  );
}

test('erasure retries the same operation and Back does not restore the name', async ({ page }) => {
  const data = await open(page);
  const keys: string[] = [];
  await page.route('**/customers/one/anonymize', (route) => {
    const key = route.request().headers()['idempotency-key'] ?? '';
    keys.push(key);
    if (keys.length === 1) {
      data.customers = [];
      data.one = { ...client, name: '—', phone: null, anonymizedAt: '2026-12-26T00:00:00Z' };
      return route.abort();
    }
    if (!key || key !== keys[0])
      return route.fulfill({ status: 409, json: { error: { code: 'CUSTOMER_ANONYMIZED' } } });
    return route.fulfill({ json: {} });
  });
  await page.locator('.list-row').click();
  for (let i = 0; i < 2; i++) {
    await page.getByText('Erase client data', { exact: true }).click();
    await page.getByText('Yes, erase the data').click();
  }
  await expect.poll(() => keys.length).toBe(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText(client.name)).toHaveCount(0);
  await page.goto('/en/app/clients?sort=recent');
  await page.goBack();
  await expect(page.getByText('No clients yet.', { exact: false })).toBeVisible();
  await expect(page.getByText(client.name)).toHaveCount(0);
});

test('a long name fits the list and the card at double text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const name = 'A'.repeat(120);
  await open(page, name);
  const row = page.locator('.list-row');
  expect.soft(await row.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await row.click();
  const title = page.getByRole('dialog').getByText(name, { exact: true });
  await expect(title).toBeVisible();
  await expect(page.locator('input[name=name]')).toBeInViewport();
  expect(await page.locator('.sheet-body').evaluate((el) => el.clientHeight)).toBeGreaterThan(100);
  expect(await title.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(320);
});
