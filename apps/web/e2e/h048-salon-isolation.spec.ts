import { randomUUID } from 'node:crypto';
import { expect, test, type APIResponse } from '@playwright/test';
import { addDays, formatPrice, todayIn } from '../lib/time';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

test.use({ extraHTTPHeaders: freshAddress() });

test('H048: one owner sees separate customers, tills, products and teams after counter sales', async ({
  page,
  request,
}) => {
  async function json(response: APIResponse) {
    await expect(response).toBeOK();
    return response.json();
  }
  async function user(name: string) {
    const email = randomUUID() + '@example.com';
    const password = randomUUID();
    await expect(
      await request.post('/v1/auth/register', { data: { name, email, password } }),
    ).toBeOK();
    const mail = await waitForEmail(email, /Potwierdź adres/);
    const token = decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]!);
    await expect(await request.post('/v1/auth/verify-email', { data: { token } })).toBeOK();
    const login = await json(
      await request.post('/v1/auth/login', { data: { email, password, clientType: 'mobile' } }),
    );
    return { email, password, headers: { Authorization: 'Bearer ' + login.accessToken } };
  }
  const owner = await user('Owner H048');
  const headers = owner.headers;
  async function create(path: string, data: object): Promise<string> {
    return (await json(await request.post(path, { headers, data }))).id;
  }
  // Customers are shared by branches within an organization. Use two independent salons.
  async function salon(
    name: string,
    client: string,
    staff: string,
    product: string,
    price: number,
  ) {
    const orgId = await create('/v1/organizations', { name });
    const org = '/v1/organizations/' + orgId;
    const locationId = await create(org + '/locations', {
      name,
      city: 'Warszawa',
      postalCode: '00-001',
      addressLine: 'Testowa 1',
    });
    const base = org + '/locations/' + locationId;
    const customerId = await create(org + '/customers', { name: client, phone: '+48500600481' });
    const serviceId = await create(base + '/services', {
      name: 'Combo',
      durationMinutes: 30,
      priceGrosze: 8000,
    });
    const saleStaffId = await create(base + '/staff', {
      displayName: staff,
      serviceIds: [serviceId],
    });
    // Managers see customers with visits at their own location.
    await create(base + '/appointments', {
      staffId: saleStaffId,
      serviceId,
      start: addDays(todayIn('Europe/Warsaw'), 2) + 'T10:00:00Z',
      allowOutsideHours: true,
      customerId,
    });
    const productId = await create(base + '/products', {
      name: product,
      priceGrosze: price,
      stockQuantity: 4,
    });
    const items = [{ productId, quantity: 1, available: 4, unitPriceGrosze: price }];
    return {
      orgId,
      org,
      locationId,
      base,
      name,
      client,
      staff,
      product,
      price,
      sale: { items, customerId, saleStaffId, paymentMethod: 'cash' },
    };
  }
  const a = await salon('Studio Północ', 'Jan Polny', 'Anna Brzoza', 'Wosk', 2301);
  const b = await salon('Studio Południe', 'Ewa Las', 'Adam Sosna', 'Olejek', 4702);
  const manager = await user('Manager H048');
  await expect(
    await request.post(a.org + '/invitations', {
      headers,
      data: { email: manager.email, role: 'manager', locationIds: [a.locationId] },
    }),
  ).toBeOK();
  const invite = await waitForEmail(manager.email, /Zaproszenie/);
  const code = /\/invite\/(\S+)/.exec(invite.text)![1];
  await expect(
    await request.post('/v1/invitations/' + code + '/accept', { headers: manager.headers }),
  ).toBeOK();

  const sell = (base: string, data: object, auth = headers) =>
    request.post(base + '/counter-sales', {
      headers: { ...auth, 'Idempotency-Key': randomUUID() },
      data,
    });
  // Even an owner of both salons cannot mix their records on a receipt.
  for (const foreign of [
    { customerId: b.sale.customerId },
    { saleStaffId: b.sale.saleStaffId },
    { items: b.sale.items },
  ]) {
    expect((await sell(a.base, { ...a.sale, ...foreign })).status()).toBe(404);
  }
  expect((await sell(b.base, b.sale, manager.headers)).status()).toBe(404);
  await expect(await sell(a.base, a.sale, manager.headers)).toBeOK();
  await expect(await sell(b.base, b.sale)).toBeOK();

  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(owner.email);
  await page.getByLabel('Hasło').fill(owner.password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/pl\/app\/calendar/);
  await expect(page.locator('.sidebar')).toBeVisible();
  for (const [own, other] of [
    [a, b],
    [b, a],
  ] as const) {
    // The cabinet's dropdown switches branches only. Restore each organization in the same session.
    await page.evaluate((id) => localStorage.setItem('bp.org', id), own.orgId);
    await page.goto('/pl/app/clients');
    await expect(page.locator('.sidebar')).toContainText(own.name);
    await page.setViewportSize({ width: 320, height: 844 });
    await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
    await expect(page.getByText(own.client, { exact: true })).toBeVisible();
    await expect(page.getByText(other.client, { exact: true })).toHaveCount(0);
    await page.getByText(own.client, { exact: true }).click();
    const bought = page.getByTestId('client-products');
    await expect(bought).toContainText(own.product);
    await expect(bought).not.toContainText(other.product);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/pl/app/team');
    await expect(page.getByText(own.staff, { exact: true })).toBeVisible();
    await expect(page.getByText(other.staff, { exact: true })).toHaveCount(0);
    await page.goto('/pl/app/shop');
    const products = page.getByTestId('products');
    await expect(products.getByRole('button', { name: 'Szczegóły: ' + own.product })).toBeVisible();
    await expect(products).not.toContainText(other.product);
    const stock = await json(await request.get(own.base + '/products', { headers }));
    expect(stock.products).toEqual([
      expect.objectContaining({ name: own.product, stockQuantity: 3 }),
    ]);
    await page.goto('/pl/app/calendar');
    await page.getByTestId('till-close').click();
    const till = page.getByTestId('till-close-form');
    await expect(till).toContainText(formatPrice(own.price, 'PLN', 'pl-PL'));
    await expect(till).not.toContainText(formatPrice(other.price, 'PLN', 'pl-PL'));
  }
});
