import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Locator,
} from '@playwright/test';
import type { Calendar, DayReport } from '../../mobile-business/src/api';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

// Keep browser requests visible to Playwright even after the cabinet registers its service worker.
test.use({ extraHTTPHeaders: freshAddress(), serviceWorkers: 'block' });

async function json<T>(res: APIResponse): Promise<T> {
  await expect(res).toBeOK();
  return res.json();
}

// Lose only the reply. The real server must have committed before the browser sees a failure.
async function loseReply(button: Locator, path: string) {
  const page = button.page();
  let saved: APIResponse | undefined;
  await page.route(
    '**' + path,
    async (route) => {
      saved = await route.fetch();
      await route.abort('connectionreset');
    },
    { times: 1 },
  );
  const [sent] = await Promise.all([
    page.waitForEvent('requestfailed', (r) => r.url().endsWith(path)),
    button.click(),
  ]);
  await expect(saved!).toBeOK();
  return { sent, saved: saved! };
}

async function setup(api: APIRequestContext) {
  const salon = await createRoleSalon(api);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const [loc] = await json<{ id: string; slug: string; version: number }[]>(
    await api.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + loc!.id;
  await expect(
    await api.patch(base, {
      headers,
      data: {
        version: loc!.version,
        onlineBookingEnabled: true,
        bookingTerms: 'Regulamin rezerwacji H055.',
        privacyPolicy: 'Administratorem danych jest salon H055.',
        settlementMode: 'required',
        countCash: false,
        shopFulfillment: ['pickup_at_salon'],
      },
    }),
  ).toBeOK();
  const report = async (date: string) =>
    json<DayReport>(await api.get(base + '/reports/day-report', { headers, params: { date } }));
  return { salon, headers, base, slug: loc!.slug, report };
}

test('lost booking, payment and shift replies leave one visit, one payment and the original settlement', async ({
  page,
  request,
}) => {
  const { salon, headers, base, slug, report } = await setup(request);
  const team = await json<{ id: string; userId: string | null; serviceIds: string[] }[]>(
    await request.get(base + '/staff', { headers }),
  );
  const staff = team.find((s) => s.userId)!;
  await page.goto('/pl/b/' + slug + '?service=' + staff.serviceIds[0] + '&staff=' + staff.id);
  await page.locator('.times button').first().click();
  const email = 'visit-' + randomUUID() + '@example.com';
  await page.getByLabel('Imię i nazwisko').fill('Anna H055');
  await page.getByLabel('Telefon').fill('600 100 391');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel(/Akceptuję regulamin rezerwacji/).check();
  await page.getByRole('button', { name: 'Wyślij kod' }).click();
  const mail = await waitForEmail(email, /Kod potwierdzenia/);
  await page.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
  const confirm = page.getByRole('button', { name: 'Potwierdź wizytę' });
  const booking = await loseReply(confirm, '/confirm');
  const { appointment } = await booking.saved.json();
  await expect(page.locator('#confirm-action-error')).toBeVisible();
  const [retry] = await Promise.all([page.waitForResponse(booking.sent.url()), confirm.click()]);
  expect((await retry.json()).appointment.id).toBe(appointment.id);
  await expect(page.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();

  const session = await salon.login('staff');
  const calendar = await json<Calendar>(
    await request.get(base + '/calendar', {
      headers: { Authorization: 'Bearer ' + session.accessToken },
      params: { from: appointment.date, to: appointment.date },
    }),
  );
  expect(calendar.appointments.filter((a) => a.source === 'online')).toMatchObject([
    {
      id: appointment.id,
      status: 'confirmed',
      staff: { id: staff.id },
      customer: { name: 'Anna H055' },
    },
  ]);

  // A public slot is always in the future. Give this employee a completed shift yesterday.
  execFileSync(
    'psql',
    [
      (process.env.DATABASE_URL ?? '').replace(/\?.*$/, ''),
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-v',
      'id=' + appointment.id,
    ],
    {
      input: `WITH shift AS (
   SELECT ((now() AT TIME ZONE 'Europe/Warsaw')::date - 1 + time '12:00') AT TIME ZONE 'Europe/Warsaw' AS start_time
 )
 UPDATE appointment SET start_at=start_time, end_at=start_time+interval '30 minutes',
   blocked_until=start_time+interval '30 minutes' FROM shift WHERE id=:'id'::uuid;`,
    },
  );
  const visit = base + '/appointments/' + appointment.id;
  const { version } = await json<{ version: number }>(await request.get(visit, { headers }));
  const { date } = await json<{ date: string }>(
    await request.post(visit + '/status', { headers, data: { version, status: 'completed' } }),
  );
  const app = await serveApp('mobile-business');
  try {
    await seedBusinessLocale(page);
    await page.addInitScript(
      (token) => localStorage.setItem('beauty.business.refreshToken', token),
      session.refreshToken,
    );
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(app.url);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('Zaznacz klientów').click();
    await expect(page.getByText('Anna H055')).toBeVisible();
    await button('Gotówka').click();
    const pay = page.getByRole('button', { name: /^Rozlicz · 80/ });
    const payment = await loseReply(pay, visit + '/payment');
    await expect(pay).toBeDisabled();
    // The app requires a refresh. Replay the original wire request too, as a transport retry.
    const repeated = await page.request.fetch(payment.sent);
    await expect(repeated).toBeOK();
    expect(await repeated.json()).toEqual(await payment.saved.json());
    const refresh = button(DICTIONARIES.pl.day.refresh);
    await refresh.click();
    const finish = button('Zakończ zmianę');
    await expect(finish).toBeEnabled();
    const shift = await loseReply(finish, base + '/reports/settlement');
    const before = await report(date);
    expect(before.staff).toMatchObject([
      { id: staff.id, settled: true, settledAt: expect.any(String) },
    ]);
    await expect(await page.request.fetch(shift.sent)).toBeOK();
    await refresh.click();
    await expect(button('Zmiana zakończona')).toBeDisabled();
    expect(await report(date)).toMatchObject({
      revenueGrosze: 8000,
      payments: [{ method: 'cash', amountGrosze: 8000 }],
      staff: [
        {
          id: staff.id,
          settled: true,
          settledAt: before.staff[0]!.settledAt,
          rows: [{ visitId: appointment.id, paid: true, amountGrosze: 8000 }],
        },
      ],
    });
  } finally {
    app.server.close();
  }
});

test('retrying a handover shows one delivered order to the buyer and one sale to the owner', async ({
  page,
  request,
}) => {
  const { salon, headers, base, slug, report } = await setup(request);
  const product = await json<{ id: string }>(
    await request.post(base + '/products', {
      headers,
      data: { name: 'Wosk H055', priceGrosze: 2500, stockQuantity: 3, inSalonShop: true },
    }),
  );
  const shop = '/v1/public/locations/' + slug + '/shop';
  const schedule = await json<{ days: { slots: { pickupAt: string }[] }[] }>(
    await request.get(shop + '/pickups'),
  );
  const email = 'pickup-' + randomUUID() + '@example.com';
  await expect(await request.post(shop + '/orders/code', { data: { email } })).toBeOK();
  const mail = await waitForEmail(email, /Kod/i);
  const order = await json<{ id: string; statusToken: string }>(
    await request.post(shop + '/pickups', {
      headers: { accept: 'application/vnd.beauty.ticket+json' },
      data: {
        email,
        code: /\b(\d{6})\b/.exec(mail.text)![1],
        items: [{ productId: product.id, quantity: 1 }],
        pickupAt: schedule.days[0]!.slots[0]!.pickupAt,
      },
    }),
  );
  const path = base + '/shop/orders/' + order.id + '/status';
  await expect(await request.post(path, { headers, data: { status: 'accepted' } })).toBeOK();
  const manager = await salon.login('manager');
  await expect(
    await page.request.post('/v1/auth/refresh', {
      headers: { cookie: 'bp_refresh=' + manager.refreshToken },
      data: {},
    }),
  ).toBeOK();
  await page.goto('/pl/app/shop/orders');
  const row = page.getByTestId('shipping-order').filter({ hasText: email });
  await row.getByRole('button', { name: 'Gotówka', exact: true }).click();
  const hand = row.getByRole('button', { name: 'Gotowe, wydano' });
  const first = await loseReply(hand, path);
  const { deliveredAt } = await first.saved.json();
  expect(deliveredAt).toEqual(expect.any(String));
  await expect(row.locator(`#shipping-${order.id}-error`)).toBeVisible();
  const [retry] = await Promise.all([page.waitForResponse(first.sent.url()), hand.click()]);
  expect(retry.status()).toBe(409);
  await expect(row).toHaveCount(0);
  await page.getByRole('button', { name: 'Wydane i anulowane' }).click();
  await expect(row.locator('.status-pill')).toHaveText('Wydano');
  const receipt = await json(await request.get('/v1/public/shop/orders/' + order.statusToken));
  expect(receipt).toMatchObject({ status: 'delivered', deliveredAt, totalGrosze: 2500 });
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(
    new Date(deliveredAt),
  );
  expect(await report(date)).toMatchObject({
    productsGrosze: 2500,
    revenueGrosze: 2500,
    sale: { quantity: 1, rows: [{ source: 'pickup', amountGrosze: 2500 }] },
  });
});
