import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

/**
 * Fix 3 (28.11.2026): "Mój sklep" → "Zamówienia". A client books and puts a pomade and a wax aside
 * for the visit. The owner sees "Zamówienia do wydania: 2" on "Mój sklep", opens the list: before
 * the visit only "Otwórz wizytę" and "Anuluj rezerwację". The wax is cancelled and moves to
 * "Wydane i anulowane". After the visit is marked "came", "Wydaj i dolicz" hands the pomade over
 * and the "Do wydania" tab is empty. Screenshot shop-orders.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `shop-orders-${run}@example.com`;
const CLIENT = `shop-orders-client-${run}@example.com`;
const DESKTOP = { width: 1280, height: 860 };

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `e2e/screenshots/${name}.png`, fullPage: true });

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

test('"Zamówienia": the owner hands over and cancels products put aside for visits (fix 3)', async ({
  browser,
  request,
}) => {
  const salon = await owner(request);
  const product = (name: string, priceGrosze: number) =>
    request.post(`${salon.base}/products`, {
      headers: salon.auth,
      data: { name, priceGrosze, stockQuantity: 3, inSalonShop: true },
    });
  const pomade = await json<{ id: string }>(await product('Pomada Reuzel różowa', 5900));
  const wax = await json<{ id: string }>(await product('Wosk matowy', 4500));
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
  for (const productId of [pomade.id, wax.id]) {
    await json(
      await request.post(`/v1/public/appointments/${confirmed.manageToken}/products`, {
        data: { productId, quantity: 1 },
      }),
    );
  }

  const desk = await browser.newContext({
    viewport: DESKTOP,
    locale: 'pl-PL',
    extraHTTPHeaders: freshAddress(),
  });
  const page = await desk.newPage();
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(OWNER);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/pl\/app\/calendar/);

  // "Mój sklep" shows how many products wait and leads to "Zamówienia".
  await page.goto('/pl/app/shop');
  const entry = page.getByTestId('my-shop-orders');
  await expect(entry).toHaveText('Zamówienia do wydania: 2 ›');
  await entry.click();
  await page.waitForURL(/\/pl\/app\/shop\/orders$/);
  await expect(page.getByRole('heading', { name: 'Zamówienia', level: 1 })).toBeVisible();

  const rows = page.getByTestId('shop-order');
  await expect(rows).toHaveCount(2);
  const pomadeRow = rows.filter({ hasText: 'Pomada Reuzel różowa' });
  const waxRow = rows.filter({ hasText: 'Wosk matowy' });
  await expect(pomadeRow.getByText('Anna Kowalska')).toBeVisible();
  await expect(pomadeRow.getByText(/59,00\s*zł/)).toBeVisible();
  await expect(pomadeRow.getByText(/· Kasia$/)).toBeVisible();
  // Before the visit took place: no hand-over, a quiet way to the visit instead.
  await expect(pomadeRow.getByRole('button', { name: /Wydaj i dolicz/ })).toHaveCount(0);
  await expect(pomadeRow.getByRole('link', { name: 'Otwórz wizytę' })).toHaveAttribute(
    'href',
    /\/pl\/app\/calendar\?date=\d{4}-\d{2}-\d{2}$/,
  );

  // Phone check 08.12 (W5): "Anuluj rezerwację" asks first, as in the visit card; "Anuluj" in
  // the question keeps the reservation and sends nothing.
  const cancelWax = waxRow.getByRole('button', { name: 'Anuluj rezerwację — Wosk matowy' });
  const cancelCalls: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/cancel')) cancelCalls.push(r.url());
  });
  page.once('dialog', (dialog) => {
    expect(dialog.type()).toBe('confirm');
    expect(dialog.message()).toBe(
      'Anulować rezerwację „Wosk matowy”? Produkt przestanie czekać na klienta.',
    );
    void dialog.dismiss();
  });
  await cancelWax.click();
  await expect(rows).toHaveCount(2);
  await expect(waxRow.getByText('Czeka')).toBeVisible();
  expect(cancelCalls).toEqual([]);
  page.on('dialog', (dialog) => void dialog.accept());

  // A refused cancel is said under its own row.
  await page.route('**/reservations/*/cancel', (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } }),
  );
  await cancelWax.click();
  await expect(waxRow.locator('.field-error')).toHaveText('Zbyt wiele prób. Odczekaj chwilę.');
  await expect(page.locator('.field-error')).toHaveCount(1);
  await page.unrouteAll({ behavior: 'wait' });
  await cancelWax.click();
  await expect(rows).toHaveCount(1);
  await expect(page.locator('.field-error')).toHaveCount(0);

  // The visit took place yesterday (visits can't be booked in the past) and is marked "came".
  const booked = await json<{ id: string; version: number }>(
    await request.get(`${salon.base}/appointments/${confirmed.appointment.id}`, {
      headers: salon.auth,
    }),
  );
  execFileSync('psql', [
    (process.env.DATABASE_URL ?? '').replace(/\?.*$/, ''),
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `UPDATE appointment SET start_at = start_at - interval '3 days', end_at = end_at - interval '3 days', blocked_until = blocked_until - interval '3 days' WHERE id = '${booked.id}'`,
  ]);
  await json(
    await request.post(`${salon.base}/appointments/${booked.id}/status`, {
      headers: salon.auth,
      data: { version: booked.version, status: 'completed' },
    }),
  );
  await page.reload();
  const give = pomadeRow.getByRole('button', { name: 'Wydaj i dolicz — Pomada Reuzel różowa' });
  await expect(give).toBeVisible();
  await shot(page, 'shop-orders');
  await give.click();
  await expect(page.getByText('Nic nie czeka na wydanie.')).toBeVisible();

  // Both moved to "Wydane i anulowane".
  await page.getByRole('button', { name: 'Wydane i anulowane' }).click();
  await expect(rows).toHaveCount(2);
  await expect(pomadeRow.getByText('Wydano')).toBeVisible();
  await expect(waxRow.getByText('Anulowano')).toBeVisible();
  await expect(page.getByRole('button', { name: /Anuluj rezerwację/ })).toHaveCount(0);
  await shot(page, 'shop-orders-done');

  // The handed pomade is the visit's usual sale and left the stock.
  const list = await json<{ products: { id: string; stockQuantity: number | null }[] }>(
    await request.get(`${salon.base}/products`, { headers: salon.auth }),
  );
  expect(list.products.find((p) => p.id === pomade.id)?.stockQuantity).toBe(2);
  expect(list.products.find((p) => p.id === wax.id)?.stockQuantity).toBe(3);
  await desk.close();
});
