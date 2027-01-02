import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

test.use({ viewport: { width: 320, height: 844 }, extraHTTPHeaders: freshAddress() });

const PASSWORD = randomUUID();
const run = randomUUID();
const OWNER = `f028-owner-${run}@example.com`;
const CLIENT = `f028-client-${run}@example.com`;

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function owner(api: APIRequestContext) {
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email: OWNER, password: PASSWORD, name: 'Właściciel' },
    }),
  );
  const mail = await waitForEmail(OWNER, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  await json(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  );
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email: OWNER, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  const auth = { Authorization: `Bearer ${login.accessToken}` };
  const name = `Zamówienia ${run}`;
  const org = await json<{ id: string }>(
    await api.post('/v1/organizations', { headers: auth, data: { name } }),
  );
  const location = await json<{ id: string; slug: string }>(
    await api.post(`/v1/organizations/${org.id}/locations`, {
      headers: auth,
      data: {
        name,
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
        onlineBookingEnabled: true,
        bookingTerms: '# Regulamin\n\nWizyta jest bezpłatna do odwołania.',
        privacyPolicy: `# Prywatność\n\nAdministratorem danych jest ${name}.`,
      },
    }),
  );
  return {
    auth,
    base: `/v1/organizations/${org.id}/locations/${location.id}`,
    slug: location.slug,
  };
}

test('F028: returning a collected order restores the last pieces for other clients', async ({
  browser,
  page,
  request,
}) => {
  const client = await browser.newPage({ viewport: { width: 320, height: 844 } });
  async function open(path: string, target = page) {
    await target.goto(path);
    await target.addStyleTag({ content: 'html {font-size:200% !important}' });
  }
  const salon = await owner(request);
  const headers = salon.auth;
  const { id: productId } = await json<{ id: string }>(
    await request.post(salon.base + '/products', {
      headers,
      data: { name: 'Pomada', priceGrosze: 1999, stockQuantity: 2, inSalonShop: true },
    }),
  );
  async function checkStock(stockQuantity: number, held: number, sold: number) {
    const list = await json<{ products: unknown[]; reserved: unknown[]; sold30Days: unknown[] }>(
      await request.get(salon.base + '/products', { headers }),
    );
    expect(list.products).toMatchObject([{ id: productId, stockQuantity }]);
    expect(list.reserved).toEqual(held ? [{ productId, quantity: held }] : []);
    expect(list.sold30Days).toEqual(sold ? [{ productId, quantity: sold }] : []);
    const catalog = await json<{ products: unknown[] }>(
      await request.get(`/v1/public/locations/${salon.slug}/products`),
    );
    expect(catalog.products).toMatchObject([{ id: productId, available: stockQuantity > held }]);
  }
  async function clientPickup() {
    await open(`/pl/b/${salon.slug}`, client);
    const catalog = client.getByTestId('salon-products');
    await catalog.getByRole('button', { name: 'Produkty salonu (1)' }).click();
    await catalog.getByRole('button', { name: /Pomada/ }).click();
    return catalog.getByRole('button', { name: 'Odbiorę przy wizycie' });
  }
  await checkStock(2, 0, 0);
  const cut = await json<{ id: string }>(
    await request.post(`${salon.base}/services`, {
      headers: salon.auth,
      data: { name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 },
    }),
  );
  const kasia = await json<{ id: string }>(
    await request.post(`${salon.base}/staff`, {
      headers: salon.auth,
      data: { displayName: 'Kasia', serviceIds: [cut.id] },
    }),
  );
  await json(
    await request.put(`${salon.base}/staff/${kasia.id}/working-hours`, {
      headers: salon.auth,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '08:00', end: '20:00' }],
        })),
      },
    }),
  );

  // The client books for the day after tomorrow and puts two products aside.
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 2);
  start.setUTCHours(12, 0, 0, 0);
  // A fresh address per call: reruns against the same API stay under the booking rate limits.
  const hold = await json<{ holdId: string; holdToken: string }>(
    await request.post(`/v1/public/locations/${salon.slug}/holds`, {
      headers: freshAddress(),
      data: { serviceId: cut.id, staffId: kasia.id, start: start.toISOString() },
    }),
  );
  await json(
    await request.post(`/v1/public/holds/${hold.holdId}/code`, {
      headers: freshAddress(),
      data: {
        holdToken: hold.holdToken,
        name: 'Anna Kowalska',
        phone: '+48 600 100 203',
        email: CLIENT,
        locale: 'pl',
        acceptTerms: true,
      },
    }),
  );
  const codeMail = await waitForEmail(CLIENT, /Kod potwierdzenia/);
  const confirmed = await json<{ manageToken: string; appointment: { id: string } }>(
    await request.post(`/v1/public/holds/${hold.holdId}/confirm`, {
      headers: freshAddress(),
      data: { holdToken: hold.holdToken, code: /\b(\d{6})\b/.exec(codeMail.text)![1]! },
    }),
  );

  await json(
    await request.post(`/v1/public/appointments/${confirmed.manageToken}/products`, {
      data: { productId, quantity: 2 },
    }),
  );
  await checkStock(2, 2, 0);
  await expect(await clientPickup()).toBeDisabled();
  const database = (process.env.DATABASE_URL ?? '').split('?')[0]!;
  if (!new URL(database).pathname.endsWith('_e2e')) throw new Error('Use an isolated e2e database');
  // The visit took place yesterday (visits can't be booked in the past) and is marked "came".
  const booked = await json<{ id: string; version: number }>(
    await request.get(`${salon.base}/appointments/${confirmed.appointment.id}`, {
      headers: salon.auth,
    }),
  );
  execFileSync('psql', [database, '-v', 'ON_ERROR_STOP=1', '-v', 'visit=' + booked.id], {
    input: `UPDATE appointment SET start_at = start_at - interval '3 days', end_at = end_at - interval '3 days', blocked_until = blocked_until - interval '3 days' WHERE id = :'visit';`,
  });
  const visit = await json<{ date: string }>(
    await request.post(`${salon.base}/appointments/${booked.id}/status`, {
      headers: salon.auth,
      data: { version: booked.version, status: 'completed' },
    }),
  );
  await open('/pl/login');
  await page.getByLabel('E-mail').fill(OWNER);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/pl\/app\/calendar/);

  // "Mój sklep" shows how many products wait and leads to "Zamówienia".
  await open('/pl/app/shop');
  const entry = page.getByTestId('my-shop-orders');
  await expect(entry).toContainText('Zamówienia do wydania: 1');
  await entry.click();
  const order = page.getByTestId('shop-order');
  await expect(order).toContainText(/39,98\s*zł/);
  await order.getByRole('button', { name: 'Wydaj i dolicz — Pomada' }).click();
  await expect(page.getByText('Nic nie czeka na wydanie.')).toBeVisible();
  await checkStock(0, 0, 2);
  await open(`/pl/app/calendar?date=${visit.date}`);
  await page.getByRole('button', { name: /Anna Kowalska/ }).click();
  const sales = page.getByTestId('visit-products');
  await expect(sales).toContainText(/Pomada × 2/);
  await expect(sales).toContainText(/Produkty: 39,98\s*zł/);
  const option = sales.getByLabel('Wybierz produkt').locator('option', { hasText: 'Pomada' });
  await expect(option).toBeDisabled();
  await sales.getByRole('button', { name: 'Usuń — Pomada' }).click();
  // A sale removed from the visit puts the client's reservation back (N69).
  await expect(option).toContainText('odłożone dla klientów: 2');
  await expect(option).toBeDisabled();
  await checkStock(2, 2, 0);
  await open('/pl/app/shop');
  const products = page.getByTestId('products');
  await products.getByRole('button', { name: 'Szczegóły: Pomada' }).click();
  await expect(products.getByLabel('W magazynie — Pomada')).toHaveValue('2');
  await products.getByRole('button', { name: 'Historia magazynu — Pomada' }).click();
  const history = products.getByTestId('stock-history');
  await expect(history).toContainText('Sprzedaż · -2 szt. → 0');
  await expect(history).toContainText('Sprzedaż usunięta · +2 szt. → 2');
  await expect(await clientPickup()).toBeDisabled();
  await client.close();
});
