import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { orderReturnWords } from '../components/shop/orderReturnWords';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

const w = orderReturnWords.pl;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** A salon with a courier, and a delivered order the signed-in buyer complains about. */
async function prepare(api: APIRequestContext) {
  const run = randomUUID();
  const email = `owner-${run}@example.com`;
  const buyer = `buyer-${run}@example.com`;
  const password = randomUUID();
  async function call(
    method: 'post' | 'put',
    path: string,
    options: Parameters<APIRequestContext['post']>[1] = {},
  ) {
    const response = await api[method](path, {
      ...options,
      headers: { ...freshAddress(), ...options.headers },
    });
    await expect(response).toBeOK();
    return response.status() === 204 ? null : await response.json().catch(() => null);
  }
  const post = (path: string, data: object, headers = {}) => call('post', path, { data, headers });
  await post('/v1/auth/register', { name: 'Ola Nowak', email, password });
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]!);
  await post('/v1/auth/verify-email', { token });
  const owner = {
    Authorization:
      'Bearer ' +
      (await post('/v1/auth/login', { email, password, clientType: 'mobile' })).accessToken,
  };
  const org = await post('/v1/organizations', { name: 'Salon N51' }, owner);
  const locations = `/v1/organizations/${org.id}/locations`;
  const location = await post(
    locations,
    {
      name: 'Salon N51 ' + run.slice(0, 8),
      addressLine: 'ul. Prosta 5',
      city: 'Warszawa',
      postalCode: '00-001',
      onlineBookingEnabled: true,
      bookingTerms: 'Regulamin.',
      privacyPolicy: 'Administratorem danych jest salon.',
      shopFulfillment: ['pickup_at_salon', 'shipping'],
      shippingPriceGrosze: 1500,
    },
    owner,
  );
  const base = `${locations}/${location.id}`;
  const product = await post(
    base + '/products',
    { name: 'Serum N51', priceGrosze: 4000, inSalonShop: true, stockQuantity: 5 },
    owner,
  );
  await post('/v1/client/auth/code', { email: buyer, locale: 'pl' });
  const code = /\b\d{6}\b/.exec(
    (await waitForEmail(buyer, /Kod logowania do Twoich wizyt/)).text,
  )![0];
  const client = {
    Authorization:
      'Bearer ' +
      (await post('/v1/client/auth/verify', { email: buyer, code, clientType: 'mobile' })).token,
  };
  const order = await post(
    `/v1/client/locations/${location.slug}/shop/orders`,
    {
      locale: 'pl',
      name: 'Anna Kowalska',
      phone: '+48600100200',
      street: 'Polna 2',
      postalCode: '00-001',
      city: 'Warszawa',
      country: 'PL',
      expectedShippingGrosze: 1500,
      items: [{ productId: product.id, quantity: 2, expectedPriceGrosze: 4000 }],
    },
    { ...client, 'idempotency-key': randomUUID() },
  );
  for (const change of [
    { status: 'accepted' },
    { status: 'shipped', carrier: 'dpd', trackingNumber: 'N51' },
    { status: 'delivered' },
  ])
    await post(`${base}/shop/orders/${order.id}/status`, change, owner);
  const returns = `/v1/client/shop/orders/${order.id}/returns`;
  const state = await (
    await api.get(returns, { headers: { ...freshAddress(), ...client } })
  ).json();
  const claim = await post(
    returns,
    {
      kind: 'damaged',
      requestId: randomUUID(),
      description: 'Pęknięta butelka',
      items: [{ orderItemId: state.items[0].orderItemId, quantity: 1 }],
    },
    client,
  );
  await call('put', `${returns}/${claim.id}/photos/1`, {
    data: PNG,
    headers: { ...client, 'content-type': 'image/png' },
  });
  return { email, password, base, owner, productId: product.id };
}

test('the cabinet takes a return through: photo, decision, pieces for sale, money', async ({
  page,
  request,
}, info) => {
  const { email, password, base, owner, productId } = await prepare(request);
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.setExtraHTTPHeaders(freshAddress());
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Hasło').fill(password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(page).toHaveURL(/\/pl\/app/);
  await page.goto('/pl/app/shop/orders');
  const row = page.getByTestId('order-return');
  await expect(row).toContainText(w.damaged);
  await expect(row).toContainText('Anna Kowalska · +48600100200');
  await expect(row).toContainText('Serum N51 × 1');
  await expect(row).toContainText('Pęknięta butelka');
  await expect(row.getByRole('img', { name: 'Zdjęcie 1' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: info.outputPath('request.png') });

  const button = (name: string) => row.getByRole('button', { name, exact: true });
  await button(w.accept).click();
  await expect(row).toContainText(w.accepted);
  await button(w.arrived).click();
  await row.getByLabel(/^Serum N51/).fill('1');
  await button(w.arrived).click();
  await expect(row).toContainText(w.received);
  await button(w.refund).click();
  const amount = row.getByLabel(new RegExp('^' + w.amount));
  await expect(amount).toHaveValue('40');
  // The browser itself stops a sum above the product and the delivery.
  await amount.fill('60');
  await button(w.refund).click();
  expect(await amount.evaluate((el: HTMLInputElement) => el.validity.rangeOverflow)).toBe(true);
  await amount.fill('40');
  await page.screenshot({ path: info.outputPath('refund.png') });
  await button(w.refund).click();
  await expect(row).toHaveCount(0);
  await page.getByRole('button', { name: 'Wydane i anulowane' }).click();
  await expect(row).toContainText(/Oddano 40,00\s?zł/);

  const list = await (await request.get(base + '/products', { headers: owner })).json();
  const product = list.products.find((p: { id: string }) => p.id === productId);
  expect(product.stockQuantity).toBe(4);
});
