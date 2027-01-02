import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Browser,
  type Page,
} from '@playwright/test';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { waitForEmail } from './mailpit';

test.use({ extraHTTPHeaders: freshAddress() });

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

async function book(client: Page, api: APIRequestContext) {
  const salon = await createRoleSalon(api);
  const owner = await salon.login('owner');
  const headers = { Authorization: 'Bearer ' + owner.accessToken };
  const [location] = await json<{ id: string; slug: string; version: number }[]>(
    await api.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + location!.id;
  await expect(
    await api.patch(base, {
      headers,
      data: {
        version: location!.version,
        onlineBookingEnabled: true,
        bookingTerms: 'Regulamin rezerwacji studia FO.',
        privacyPolicy: 'Administratorem danych jest studio FO.',
      },
    }),
  ).toBeOK();
  const staff = await json<{ id: string; userId: string | null; serviceIds: string[] }[]>(
    await api.get(base + '/staff', { headers }),
  );
  const employee = staff.find((row) => row.userId)!;
  const product = async (name: string, priceGrosze: number, stockQuantity: number) =>
    (
      await json<{ id: string }>(
        await api.post(base + '/products', {
          headers,
          data: { name, priceGrosze, stockQuantity, inSalonShop: true },
        }),
      )
    ).id;
  const oil = await product('Olejek FO', 2500, 1);
  const wax = await product('Wosk FO', 1800, 3);

  await client.goto(
    `/pl/b/${location!.slug}?service=${employee.serviceIds[0]}&staff=${employee.id}`,
  );
  await client.locator('.times button').first().click();
  const email = `fo-${randomUUID()}@example.com`;
  await client.getByLabel('Imię i nazwisko').fill('Anna FO');
  await client.getByLabel('Telefon').fill('600 100 391');
  await client.getByLabel('E-mail').fill(email);
  await client.getByLabel(/Akceptuję regulamin rezerwacji/).check();
  await client.getByRole('button', { name: 'Wyślij kod' }).click();
  const mail = await waitForEmail(email, /Kod potwierdzenia/);
  await client.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
  const [response] = await Promise.all([
    client.waitForResponse((r) => r.url().endsWith('/confirm') && r.request().method() === 'POST'),
    client.getByRole('button', { name: 'Potwierdź wizytę' }).click(),
  ]);
  expect(response.ok()).toBe(true);
  const confirmed: { appointment: { id: string }; manageToken: string } = await response.json();
  await expect(client.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();

  const offer = client.getByTestId('booked-products');
  await offer.getByRole('button', { name: '+ Dodaj produkt do tej wizyty' }).click();
  return {
    salon,
    headers,
    base,
    oil,
    wax,
    offer,
    id: confirmed.appointment.id,
    manage: '/pl/m/' + confirmed.manageToken,
  };
}

type Booking = Awaited<ReturnType<typeof book>>;

async function attend(api: APIRequestContext, booking: Booking, status: 'completed' | 'no_show') {
  // Public booking requires a future slot. Move only this fixture's timestamps into the past.
  execFileSync(
    'psql',
    [
      (process.env.DATABASE_URL ?? '').replace(/\?.*$/, ''),
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-v',
      'visit=' + booking.id,
    ],
    {
      input: `UPDATE appointment SET start_at=now()-interval '25 hours', end_at=now()-interval '24 hours 30 minutes',
           blocked_until=now()-interval '24 hours 30 minutes' WHERE id=:'visit'::uuid;`,
    },
  );
  const url = `${booking.base}/appointments/${booking.id}`;
  const { headers } = booking;
  const visit = await json<{ version: number }>(await api.get(url, { headers }));
  const marked = await json<{ version: number; date: string }>(
    await api.post(url + '/status', { headers, data: { version: visit.version, status } }),
  );
  if (status === 'completed')
    await expect(
      await api.post(url + '/payment', {
        headers,
        data: { version: marked.version, paid: true, method: 'cash' },
      }),
    ).toBeOK();
  return '/pl/app/calendar?date=' + marked.date;
}

async function cabinet(browser: Browser, booking: Booking, role: 'staff' | 'owner', url: string) {
  const page = await browser.newPage({ extraHTTPHeaders: freshAddress() });
  const session = await booking.salon.login(role);
  // Start a real web session in a separate cookie jar for each member.
  await expect(
    await page.request.post('/v1/auth/refresh', {
      headers: { cookie: 'bp_refresh=' + session.refreshToken },
      data: {},
    }),
  ).toBeOK();
  await page.goto(url);
  return page;
}

test('client, specialist and owner agree on partial and full pickup, price and the cash close', async ({
  page: client,
  browser,
  request,
}) => {
  const booking = await book(client, request);
  const { headers, base, oil, wax, offer } = booking;
  await offer.getByRole('button', { name: 'Odbiorę przy wizycie: Olejek FO' }).click();
  const waxOffer = offer
    .getByRole('listitem')
    .filter({ has: offer.page().getByRole('button', { name: 'Odbiorę przy wizycie: Wosk FO' }) });
  const addWax = waxOffer.getByRole('button');
  for (let n = 1; n <= 3; n++) {
    await addWax.click();
    await expect(waxOffer.getByText(`Już czeka na Ciebie: ${n} szt.`)).toBeVisible();
  }
  await expect(offer).toContainText(/Razem za produkty: 79,00\s*zł/);
  const updateProduct = async (id: string, data: object) => {
    await expect(await request.patch(base + '/products/' + id, { headers, data })).toBeOK();
  };
  await updateProduct(oil, { stockQuantity: 0 });
  await updateProduct(wax, { priceGrosze: 3200 });
  const calendar = await attend(request, booking, 'completed');

  const staff = await cabinet(browser, booking, 'staff', calendar);
  await staff.getByRole('button', { name: /Anna FO/ }).click();
  const toHand = staff.getByRole('dialog').getByTestId('visit-to-hand');
  const giveOil = toHand.getByRole('button', { name: 'Wydaj i dolicz — Olejek FO' });
  const giveWax = toHand.getByRole('button', { name: 'Wydaj i dolicz — Wosk FO' });
  await giveOil.click();
  await expect(toHand.getByRole('listitem').filter({ hasText: 'Olejek FO' })).toContainText(
    'Za mało sztuk w magazynie',
  );
  await giveWax.first().click();
  await expect(giveWax).toHaveCount(2);
  await client.goto(booking.manage);
  const clientRows = client.getByTestId('visit-products').getByRole('listitem');
  await expect(
    clientRows.filter({ hasText: 'Wosk FO' }).filter({ hasText: 'Odebrane' }),
  ).toHaveCount(1);
  await expect(
    clientRows.filter({ hasText: 'Wosk FO' }).filter({ hasText: 'Czeka w salonie' }),
  ).toHaveCount(2);

  const owner = await cabinet(
    browser,
    booking,
    'owner',
    '/pl/app/calendar?date=' + booking.salon.today,
  );
  const till = owner.getByTestId('till');
  await expect(till).toContainText(/Kasa dnia: 98,00\s*zł/);
  await updateProduct(oil, { stockQuantity: 1 });
  await giveOil.click();
  await expect(giveOil).toHaveCount(0);
  await giveWax.first().click();
  await expect(giveWax).toHaveCount(1);
  await giveWax.click();
  await expect(toHand.getByText('✓ Wydano')).toHaveCount(4);
  await client.reload();
  await expect(clientRows.filter({ hasText: 'Odebrane' })).toHaveCount(4);
  await owner.reload();
  await expect(till).toContainText(/Kasa dnia: 159,00\s*zł/);
  await till.getByRole('button', { name: 'Zamknij kasę' }).click();
  const form = owner.getByTestId('till-close-form');
  await expect(form).toContainText(/W tym produkty sprzedane przy wizytach: 79,00\s*zł/);
  await form.getByLabel(/Gotówka w kasie/).fill('159');
  await form.getByRole('button', { name: 'Zapisz' }).click();
  await expect(till.getByTestId('till-diff')).toHaveText('zgadza się');
  await owner.goto('/pl/app/reports');
  await owner.getByRole('button', { name: 'Ostatnie 30 dni' }).click();
  await expect(owner.getByTestId('report-products').getByRole('heading')).toHaveText(
    /Sprzedaż produktów: 79,00\s*zł/,
  );
  await staff.close();
  await owner.close();
});

test('a no-show appears as uncollected on the client link and in the salon order history', async ({
  page: client,
  request,
  browser,
}) => {
  const booking = await book(client, request);
  await booking.offer.getByRole('button', { name: 'Odbiorę przy wizycie: Olejek FO' }).click();
  await expect(booking.offer.getByText('Czeka w salonie — zapłacisz przy wizycie')).toBeVisible();
  const calendar = await attend(request, booking, 'no_show');
  await client.goto(booking.manage);
  await expect(client.getByTestId('visit-products')).toContainText(
    'Nieodebrane — rezerwacja wygasła',
  );
  const owner = await cabinet(browser, booking, 'owner', '/pl/app/shop/orders');
  await owner.getByRole('button', { name: 'Wydane i anulowane' }).click();
  const row = owner.getByTestId('shop-order').filter({ hasText: 'Olejek FO' });
  await expect(row).toContainText('Anna FO');
  await expect(row).toContainText('Nie odebrano');
  const [till] = await Promise.all([
    owner.waitForResponse((r) =>
      r.url().includes('/reports/till-close?date=' + calendar.split('date=')[1]),
    ),
    owner.goto(calendar),
  ]);
  expect(await till.json()).toMatchObject({ expectedCashGrosze: 0, visitsProductsGrosze: 0 });
  await expect(owner.getByRole('button', { name: /Anna FO/ })).toBeVisible();
  await expect(owner.getByTestId('till')).toHaveCount(0);
  await owner.close();
});

test('uncollected items stay visible to a read-only specialist and only the service reaches the till', async ({
  page: client,
  request,
  browser,
}) => {
  const booking = await book(client, request);
  await booking.offer.getByRole('button', { name: 'Odbiorę przy wizycie: Olejek FO' }).click();
  await expect(booking.offer.getByText('Czeka w salonie — zapłacisz przy wizycie')).toBeVisible();
  const calendar = await attend(request, booking, 'completed');
  const members = await json<{ membershipId: string; access: string; version: number }[]>(
    await request.get(booking.salon.base + '/members', { headers: booking.headers }),
  );
  const specialist = members.find((m) => m.access === 'specialist')!;
  await expect(
    await request.put(booking.salon.base + '/members/' + specialist.membershipId + '/permissions', {
      headers: booking.headers,
      data: {
        version: specialist.version,
        staffCategoryId: null,
        overrides: { changeOwnAppointments: false },
      },
    }),
  ).toBeOK();
  const staff = await cabinet(browser, booking, 'staff', calendar);
  await staff.getByRole('button', { name: /Anna FO/ }).click();
  const waiting = staff.getByTestId('visit-to-hand');
  await expect(waiting).toContainText('Olejek FO');
  await expect(waiting.getByRole('button', { name: /Wydaj i dolicz/ })).toHaveCount(0);
  await client.goto(booking.manage);
  await expect(client.getByTestId('visit-products')).toContainText(
    'Czeka w salonie — zapłacisz przy wizycie',
  );
  const owner = await cabinet(
    browser,
    booking,
    'owner',
    '/pl/app/calendar?date=' + booking.salon.today,
  );
  await expect(owner.getByTestId('till')).toContainText(/Kasa dnia: 80,00\s*zł/);
  await owner.goto('/pl/app/shop/orders');
  await expect(owner.getByTestId('shop-order').filter({ hasText: 'Olejek FO' })).toContainText(
    'Anna FO',
  );
  await owner.close();
  await staff.close();
});
