import { randomUUID } from 'node:crypto';
import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

async function openShop(page: Page, request: APIRequestContext, size: number) {
  const email = 'e015-' + randomUUID() + '@example.com';
  const password = randomUUID();
  const headers: Record<string, string> = freshAddress();
  async function post(url: string, data: object) {
    const response = await request.post(url, { headers, data });
    await expect(response).toBeOK();
    return response;
  }
  await post('/v1/auth/register', { email, password, name: 'Owner E015' });
  const mail = await waitForEmail(email, /Potwierdź adres/);
  await post('/v1/auth/verify-email', {
    token: decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]!),
  });
  const login = await (
    await post('/v1/auth/login', { email, password, clientType: 'mobile' })
  ).json();
  headers.Authorization = 'Bearer ' + login.accessToken;
  const org = await (await post('/v1/organizations', { name: 'Studio E015' })).json();
  const locations = '/v1/organizations/' + org.id + '/locations';
  const salon = await (
    await post(locations, {
      name: 'Studio E015',
      city: 'Warszawa',
      postalCode: '00-001',
      addressLine: 'Testowa 1',
    })
  ).json();
  const base = locations + '/' + salon.id;
  const url = base + '/products';
  for (let i = 0; i < size; i++)
    await post(url, { name: 'Wosk ' + i, priceGrosze: 2500, stockQuantity: 4 });
  await page.setExtraHTTPHeaders(freshAddress());
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Hasło').fill(password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/pl\/app\/calendar/);
  await page.locator('.sidebar').getByRole('link', { name: 'Produkty', exact: true }).click();
  const products = page.getByTestId('products');
  await expect(products.getByRole('button', { name: 'Szczegóły: Wosk 0' })).toBeVisible();
  return {
    products,
    base,
    post,
    url,
    stock: async () => {
      const response = await request.get(url, { headers });
      await expect(response).toBeOK();
      return (await response.json()).products.map(
        (p: { stockQuantity: number }) => p.stockQuantity,
      );
    },
  };
}

async function narrow(page: Page) {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
}

test('replays a lost receipt for twelve products once', async ({ page, request }) => {
  const { products, url, stock } = await openShop(page, request, 12);
  await products.getByRole('button', { name: 'Przyjmij dostawę', exact: true }).click();
  const box = products.getByTestId('delivery');
  const inputs = box.getByRole('textbox');
  await expect(inputs).toHaveCount(12);
  await narrow(page);
  for (const input of await inputs.all()) await input.fill('2');
  const keys: string[] = [];
  await page.route('**' + url + '/delivery', async (route) => {
    keys.push(route.request().headers()['idempotency-key']!);
    if (keys.length === 1) {
      const result = await route.fetch();
      await expect(result).toBeOK();
      return route.abort();
    }
    return route.continue();
  });
  const save = box.getByRole('button');
  await save.click();
  await expect(box.getByRole('alert')).toBeVisible();
  expect(await stock()).toEqual(Array(12).fill(6));
  await save.click();
  await expect(products.getByTestId('delivery-done')).toBeVisible();
  expect(keys[0]).toBeTruthy();
  expect(keys).toEqual([keys[0], keys[0]]);
  expect(await stock()).toEqual(Array(12).fill(6));
});

test('flags only products changed between check and save and keeps counts', async ({
  page,
  request,
}) => {
  const { products, base, url, post, stock } = await openShop(page, request, 3);
  const service = await (
    await post(base + '/services', { name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
  ).json();
  const staff = await (
    await post(base + '/staff', { displayName: 'Ilian', serviceIds: [service.id] })
  ).json();
  // The salon's yesterday: after midnight in Warsaw the UTC date is still a day behind.
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const yesterday = new Date(Date.parse(today + 'T12:00:00Z') - 86400000);
  const visit = await (
    await post(base + '/appointments', {
      staffId: staff.id,
      serviceId: service.id,
      start: yesterday.toISOString(),
      alreadyHappened: true,
      customer: { name: 'Jan Nowak', phone: '+48600000002' },
    })
  ).json();
  await products.getByRole('button', { name: 'Inwentaryzacja', exact: true }).click();
  const box = products.getByTestId('stocktake');
  const inputs = box.getByRole('textbox');
  await narrow(page);
  for (const [i, n] of ['0', '2', '100000'].entries()) await inputs.nth(i).fill(n);
  const ids = await inputs.evaluateAll((nodes) =>
    nodes.map((node) => node.id.slice('stocktake-'.length)),
  );
  await page.route(
    '**' + url + '/stocktake',
    async (route) => {
      for (const productId of ids.slice(0, 2))
        await post(base + '/appointments/' + visit.id + '/products', { productId, quantity: 1 });
      await route.continue();
    },
    { times: 1 },
  );
  const response = page.waitForResponse((r) => r.url().endsWith('/stocktake'));
  await box.getByRole('button').click();
  const result = await response;
  expect(result.status()).toBe(409);
  expect(
    result
      .request()
      .postDataJSON()
      .counts.map((x: { expectedQuantity: number }) => x.expectedQuantity),
  ).toEqual([4, 4, 4]);
  await expect(box.getByRole('alert')).toHaveCount(2);
  await expect(inputs.first()).toBeFocused();
  for (const [i, n] of ['0', '2', '100000'].entries()) {
    await expect(inputs.nth(i)).toHaveValue(n);
    if (i < 2) await expect(inputs.nth(i)).toHaveAccessibleDescription(/Stan magazynowy/);
  }
  expect(await stock()).toEqual([3, 3, 4]);
  await inputs.first().fill('1');
  await inputs.nth(1).fill('3');
  await box.getByRole('button').click();
  await expect(products.getByTestId('stocktake-done')).toBeVisible();
  expect(await stock()).toEqual([1, 3, 100000]);
});

test('editing a failed delivery creates a new key and closing does not save', async ({
  page,
  request,
}) => {
  const { products, url, stock } = await openShop(page, request, 1);
  const toggle = products.getByRole('button', { name: 'Przyjmij dostawę', exact: true });
  await toggle.click();
  const box = products.getByTestId('delivery');
  const input = box.getByRole('textbox');
  await input.fill('7');
  await toggle.click();
  await expect(box).toBeHidden();
  expect(await stock()).toEqual([4]);
  await toggle.click();
  await narrow(page);
  const save = box.getByRole('button');
  for (const n of ['', '0', '1.5']) {
    await input.fill(n);
    await save.click();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
  }
  await input.fill('100000');
  const keys: string[] = [];
  await page.route('**' + url + '/delivery', (route) => {
    keys.push(route.request().headers()['idempotency-key']!);
    return route.continue();
  });
  await save.click();
  await expect(box.getByRole('alert')).toBeVisible();
  await expect(input).toHaveValue('100000');
  await input.fill('3');
  await save.click();
  await expect(products.getByTestId('delivery-done')).toBeVisible();
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBeTruthy();
  expect(keys[1]).not.toBe(keys[0]);
  expect(await stock()).toEqual([7]);
});

for (const [action, field, button, after] of [
  ['restock', 'Dostawa', 'Przyjmij', 5],
  ['write-off', 'Ile sztuk', 'Odpis', 3],
] as const) {
  test(
    'retries one lost ' + action + ' response without duplicating a movement',
    async ({ page, request }) => {
      const { products, url, stock } = await openShop(page, request, 1);
      await products.getByRole('button', { name: 'Szczegóły: Wosk 0' }).click();
      if (action === 'write-off')
        await products.getByRole('button', { name: 'Odpis', exact: true }).click();
      const input = products.getByLabel(field + ' — Wosk 0', { exact: true });
      const save = products.getByRole('button', { name: button + ' — Wosk 0', exact: true });
      const keys: string[] = [];
      await page.route('**' + url + '/*/' + action, async (route) => {
        keys.push(route.request().headers()['idempotency-key']!);
        if (keys.length === 1) {
          await expect(await route.fetch()).toBeOK();
          return route.abort();
        }
        return route.continue();
      });
      await input.fill('1');
      await save.click();
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      await save.click();
      await expect(input).toHaveValue('');
      expect(keys[0]).toBeTruthy();
      expect(keys).toEqual([keys[0], keys[0]]);
      expect(await stock()).toEqual([after]);
      await input.fill('1');
      await save.click();
      await expect(input).toHaveValue('');
      expect(keys[2]).toBeTruthy();
      expect(keys[2]).not.toBe(keys[0]);
      expect(await stock()).toEqual([after * 2 - 4]);
    },
  );
}
