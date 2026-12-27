import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { addDays, todayIn, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

const wax = 'Wosk FP';
const customer = 'Anna FP';
const password = randomUUID();
const tz = 'Europe/Warsaw';
const salonDay = (offset: number) => addDays(todayIn(tz), offset);
const days = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  intervals: [{ start: '09:00', end: '18:00' }],
}));

test.beforeEach(async ({ page }) => {
  await page.setExtraHTTPHeaders(freshAddress());
});

async function post<T>(
  api: APIRequestContext,
  path: string,
  data: object,
  headers = freshAddress(),
): Promise<T> {
  const response = await api.post(path, { data, headers });
  await expect(response).toBeOK();
  return response.json();
}

async function account(api: APIRequestContext, email: string, name: string) {
  await post(api, '/v1/auth/register', { email, password, name });
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await post(api, '/v1/auth/verify-email', { token: decodeURIComponent(token) });
  const login = await post<{ accessToken: string }>(api, '/v1/auth/login', {
    email,
    password,
    clientType: 'mobile',
  });
  return { Authorization: `Bearer ${login.accessToken}` };
}

async function setup(api: APIRequestContext, completed = false) {
  const run = randomUUID();
  const ownerEmail = `fp-owner-${run}@example.com`;
  const staffEmail = `fp-staff-${run}@example.com`;
  const clientEmail = `fp-client-${run}@example.com`;
  const owner = await account(api, ownerEmail, 'FP Owner');
  const staff = await account(api, staffEmail, 'Ola FP');
  const org = await post<{ id: string }>(api, '/v1/organizations', { name: 'Salon FP' }, owner);
  const orgPath = `/v1/organizations/${org.id}`;
  const location = await post<{ id: string }>(
    api,
    `${orgPath}/locations`,
    {
      name: `Salon FP ${run}`,
      addressLine: 'ul. Testowa 4',
      city: 'Warszawa',
      postalCode: '00-001',
      onlineBookingEnabled: true,
      bookingTerms: '# Regulamin rezerwacji\n\nPłatność w salonie.',
      privacyPolicy: '# Polityka prywatności\n\nAdministratorem jest Salon FP.',
    },
    owner,
  );
  const base = `${orgPath}/locations/${location.id}`;
  const service = await post<{ id: string }>(
    api,
    `${base}/services`,
    { name: 'Broda FP', durationMinutes: 30, priceGrosze: 5500 },
    owner,
  );
  const cut = await post<{ id: string }>(
    api,
    `${base}/services`,
    { name: 'Strzyżenie FP', durationMinutes: 45, priceGrosze: 7000 },
    owner,
  );
  const profiles: string[] = [];
  for (const displayName of ['Kasia FP', 'Ola FP']) {
    const profile = await post<{ id: string }>(
      api,
      `${base}/staff`,
      { displayName, serviceIds: [service.id, cut.id] },
      owner,
    );
    await expect(
      await api.put(`${base}/staff/${profile.id}/working-hours`, {
        headers: owner,
        data: { days },
      }),
    ).toBeOK();
    profiles.push(profile.id);
  }
  await post(
    api,
    `${orgPath}/invitations`,
    { email: staffEmail, role: 'staff', locationIds: [location.id], staffMemberId: profiles[1] },
    owner,
  );
  const invitation = await waitForEmail(staffEmail, /Zaproszenie/);
  await post(
    api,
    `/v1/invitations/${/\/invite\/(\S+)/.exec(invitation.text)![1]}/accept`,
    {},
    staff,
  );
  const product = await post<{ id: string }>(
    api,
    `${base}/products`,
    { name: wax, stockQuantity: 2, priceGrosze: 3500, inSalonShop: true },
    owner,
  );
  const start = new Date(zonedToInstant(salonDay(completed ? -1 : 4), 12 * 60, tz));
  const visit = await post<{ id: string; date: string }>(
    api,
    `${base}/appointments`,
    {
      staffId: profiles[0],
      serviceId: service.id,
      start: start.toISOString(),
      alreadyHappened: completed,
      customer: { name: customer, phone: '+48600100277', email: clientEmail },
    },
    owner,
  );
  return {
    ownerEmail,
    staffEmail,
    clientEmail,
    visit,
    owner,
    base,
    product,
    cut,
    ola: profiles[1]!,
  };
}

async function confirmationLink(email: string) {
  const confirmation = await waitForEmail(email, /Wizyta potwierdzona/);
  return /\/pl\/m\/[\w-]+/.exec(confirmation.text)![0];
}

async function signIn(page: Page, email: string) {
  // The web login sets this browser context's refresh cookie.
  await expect(
    await page.request.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password },
    }),
  ).toBeOK();
}

async function calendar(page: Page, date: string) {
  await page.goto(`/pl/app/calendar?date=${date}`);
  const grid = page.getByTestId('calendar-day');
  await expect(grid).toBeVisible();
  return grid.getByRole('button', { name: /Anna FP/ });
}

async function checkCard(page: Page, date: string, time: string, staff: string) {
  const event = await calendar(page, date);
  await expect(event).toHaveCount(1);
  await expect(event).toContainText(time);
  await event.click();
  const card = page.getByRole('dialog');
  await expect(card.getByText(staff, { exact: true })).toBeVisible();
  await expect(card.getByTestId('visit-to-hand').getByRole('listitem')).toHaveCount(1);
  await expect(card.getByTestId('visit-to-hand')).toContainText(wax);
  return card;
}

test('FP: change time by link, reassign in the cabinet, then cancel, transfer and remove the product', async ({
  browser,
  page: client,
  request,
}) => {
  const salon = await setup(request);
  const link = await confirmationLink(salon.clientEmail);
  const desk = await browser.newPage({ locale: 'pl-PL', extraHTTPHeaders: freshAddress() });
  const master = await browser.newPage({ locale: 'pl-PL', extraHTTPHeaders: freshAddress() });
  try {
    await signIn(desk, salon.ownerEmail);
    await signIn(master, salon.staffEmail);
    await client.goto(link);
    const products = client.getByTestId('visit-products');
    await products.getByRole('button', { name: '+ Dodaj produkt do tej wizyty' }).click();
    await products.getByRole('button', { name: `Odbiorę przy wizycie: ${wax}` }).click();
    await expect(products.getByText('Czeka w salonie — zapłacisz przy wizycie')).toBeVisible();
    await client.getByRole('button', { name: 'Zmień termin' }).click();
    // Pick a future day so both client actions stay outside the cancellation deadline.
    await client.locator('.day-strip button').nth(2).click();
    await client.getByRole('button', { name: '11:00', exact: true }).click();
    const movedPromise = client.waitForResponse(
      (r) => r.url().endsWith('/reschedule') && r.request().method() === 'POST',
    );
    await client.getByRole('button', { name: 'Tak, przenieś' }).click();
    const moved = await movedPromise;
    expect(moved.ok()).toBeTruthy();
    const { date } = (await moved.json()) as { date: string };
    await expect(client.getByText('Termin zmieniony.')).toBeVisible();
    await expect(products.getByRole('listitem').filter({ hasText: wax })).toHaveCount(1);
    const before = await checkCard(desk, date, '11:00', 'Kasia FP');
    // Until the visit is Ola's, she only sees it (owner 27.12.2026): no moving, no product.
    const colleague = await calendar(master, date);
    await expect(colleague).toHaveCount(1);
    await colleague.click();
    const look = master.getByRole('dialog');
    await expect(look.getByText('Kasia FP', { exact: true })).toBeVisible();
    await expect(look.getByRole('button', { name: 'Przenieś', exact: true })).toHaveCount(0);
    await expect(look.getByTestId('visit-to-hand')).toHaveCount(0);
    await before.getByRole('button', { name: 'Przenieś', exact: true }).click();
    await before.getByLabel('Specjalista').selectOption({ label: 'Ola FP' });
    await before.getByLabel('Godzina').fill('14:00');
    await before.getByRole('button', { name: 'Przenieś wizytę' }).click();
    await expect(before.getByText('Ola FP', { exact: true })).toBeVisible();
    await checkCard(master, date, '14:00', 'Ola FP');
    await client.reload();
    await expect(client.locator('.summary').first()).toContainText('14:00');
    await expect(client.locator('.summary').first()).toContainText('Ola FP');
    await expect(products.getByRole('listitem')).toContainText(wax);

    const card = await checkCard(desk, date, '14:00', 'Ola FP');
    await card.getByRole('button', { name: 'Odwołaj wizytę' }).click();
    await card.getByLabel('Powód odwołania').fill('Na prośbę klientki');
    await card.getByRole('button', { name: 'Odwołaj', exact: true }).click();
    await expect(card.getByText('Odwołana', { exact: true }).first()).toBeVisible();
    for (const viewer of [master, desk]) {
      const event = await calendar(viewer, date);
      await expect(event).toHaveCount(0);
      await viewer.getByLabel('Pokaż odwołane').check();
      await event.click();
      const cancelled = viewer.getByRole('dialog');
      await expect(cancelled.getByText('Odwołana', { exact: true }).first()).toBeVisible();
      await expect(cancelled.getByTestId('visit-to-hand')).toHaveCount(0);
    }
    // An existing future booking for this customer should keep its own product list.
    const otherStart = new Date(zonedToInstant(salonDay(8), 12 * 60, tz));
    const other = await post<{ id: string }>(
      request,
      `${salon.base}/appointments`,
      {
        staffId: salon.ola,
        serviceId: salon.cut.id,
        start: otherStart.toISOString(),
        customer: { name: customer, phone: '+48600100277', email: salon.clientEmail },
      },
      salon.owner,
    );
    await client.goto(link);
    const offer = client.getByTestId('move-products');
    await expect(offer.getByRole('listitem')).toContainText(wax);
    await offer.getByRole('link', { name: 'Wybierz nowy termin' }).click();
    // The transfer starts with the cancelled visit's service. Choose another one before booking.
    await client.getByRole('button', { name: 'Wstecz', exact: true }).click();
    await client.getByRole('button', { name: 'Wstecz', exact: true }).click();
    await client
      .getByRole('button', { name: /Strzyżenie FP/ })
      .first()
      .click();
    await client.getByRole('button', { name: /Ola FP/ }).click();
    await client.locator('.day-strip button').nth(3).click();
    await client.getByRole('button', { name: '12:00', exact: true }).click();
    await expect(client.getByTestId('booking-bringing')).toContainText(wax);
    await client.getByLabel('Imię i nazwisko').fill(customer);
    await client.getByLabel('Telefon').fill('600 100 277');
    await client.getByLabel('E-mail').fill(salon.clientEmail);
    await client.getByLabel(/Akceptuję regulamin rezerwacji/).check();
    await client.getByRole('button', { name: 'Wyślij kod' }).click();
    const code = await waitForEmail(salon.clientEmail, /Kod potwierdzenia/);
    await client.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(code.text)![1]!);
    const confirmPromise = client.waitForResponse(
      (r) => r.url().endsWith('/confirm') && r.request().method() === 'POST',
    );
    await client.getByRole('button', { name: 'Potwierdź wizytę' }).click();
    const confirmed = await confirmPromise;
    expect(confirmed.ok()).toBeTruthy();
    const { appointment, manageToken } = (await confirmed.json()) as {
      appointment: { id: string; date: string };
      manageToken: string;
    };
    expect([salon.visit.id, other.id]).not.toContain(appointment.id);
    await expect(
      client.getByTestId('booked-products').getByText('Czeka w salonie — zapłacisz przy wizycie'),
    ).toHaveCount(1);
    const oldProducts = client.waitForResponse(
      (r) => r.url().endsWith('/products') && r.request().method() === 'GET',
    );
    await client.goto(link);
    expect((await (await oldProducts).json()).reservations).toEqual([]);
    await expect(client.locator('.summary').first()).toContainText('Odwołana');
    await expect(offer).toHaveCount(0);
    const untouched = await request.get(`${salon.base}/appointments/${other.id}/reservations`, {
      headers: salon.owner,
    });
    await expect(untouched).toBeOK();
    expect((await untouched.json()).reservations).toEqual([]);
    for (const viewer of [master, desk])
      await checkCard(viewer, appointment.date, '12:00', 'Ola FP');
    await client.goto(`/pl/m/${manageToken}`);
    await expect(client.locator('.summary').first()).toContainText('Strzyżenie FP');
    await products.getByRole('button', { name: `Zrezygnuj: ${wax}` }).click();
    await expect(products.getByRole('list', { name: 'Produkty do odbioru' })).toHaveCount(0);
    for (const viewer of [master, desk]) {
      const event = await calendar(viewer, appointment.date);
      const refreshed = viewer.waitForResponse((r) =>
        r.url().endsWith(`/appointments/${appointment.id}/reservations`),
      );
      await event.click();
      expect((await (await refreshed).json()).toHandGrosze).toBe(0);
      const detail = viewer.getByRole('dialog');
      await expect(detail.getByText('Ola FP', { exact: true })).toBeVisible();
      await expect(detail.getByTestId('visit-to-hand')).toHaveCount(0);
    }
  } finally {
    await master.close();
    await desk.close();
  }
});

test('FP: a deferred product follows the next salon booking and a late cancellation triggers the salon rule', async ({
  browser,
  page: client,
  request,
}) => {
  const salon = await setup(request, true);
  await expect(
    await request.put(
      `${salon.base}/appointments/${salon.visit.id}/used-products/${salon.product.id}`,
      {
        headers: salon.owner,
        data: { used: true },
      },
    ),
  ).toBeOK();
  await expect(
    await request.put(`${salon.base}/cancellation-guard`, {
      headers: salon.owner,
      data: {
        version: 0,
        enabled: true,
        maxChanges: null,
        windowHours: 168,
        lateCancelMinutes: 7 * 24 * 60,
        maxNoShows: null,
        action: 'phone_only',
      },
    }),
  ).toBeOK();
  // A walk-in has no confirmation email. The signed-in client can open its manage link from their calendar file.
  await post(request, '/v1/client/auth/code', { email: salon.clientEmail, locale: 'pl' });
  const mail = await waitForEmail(salon.clientEmail, /Kod logowania do Twoich wizyt/);
  const login = await post<{ token: string }>(request, '/v1/client/auth/verify', {
    email: salon.clientEmail,
    code: /\b(\d{6})\b/.exec(mail.text)![1],
    clientType: 'mobile',
  });
  const ics = await post<{ url: string }>(
    request,
    `/v1/client/appointments/${salon.visit.id}/calendar-link`,
    {},
    { Authorization: `Bearer ${login.token}` },
  );
  const file = await request.get(new URL(ics.url).pathname, { headers: freshAddress() });
  await expect(file).toBeOK();
  const url = /^URL:(.+)$/m.exec((await file.text()).replace(/\r?\n /g, ''))![1]!;
  await client.goto(new URL(url).pathname);
  const used = client.getByTestId('used-products');
  await expect(used).toContainText('Nie masz jeszcze kolejnej wizyty.');
  await used.getByRole('button', { name: `Odłóż na następną wizytę: ${wax}` }).click();
  await expect(used.getByRole('button', { name: `Zrezygnuj: ${wax}` })).toBeVisible();
  await client.reload();
  await expect(used).toContainText('Odłożymy na Twoją następną wizytę');

  const desk = await browser.newPage({ locale: 'pl-PL', extraHTTPHeaders: freshAddress() });
  const master = await browser.newPage({ locale: 'pl-PL', extraHTTPHeaders: freshAddress() });
  try {
    await signIn(desk, salon.ownerEmail);
    await signIn(master, salon.staffEmail);
    await (await calendar(desk, salon.visit.date)).click();
    const card = desk.getByRole('dialog');
    await card.getByRole('button', { name: 'Umów ponownie' }).click();
    const date = salonDay(3);
    await card.getByLabel('Usługa').selectOption(salon.cut.id);
    await card.getByLabel('Specjalista').selectOption(salon.ola);
    await card.getByLabel('Data', { exact: true }).fill(date);
    await card.getByLabel('Godzina', { exact: true }).fill('15:00');
    await card.getByRole('button', { name: 'Zapisz wizytę' }).click();
    await expect(card).toBeHidden();
    for (const viewer of [master, desk]) {
      const current = await checkCard(viewer, date, '15:00', 'Ola FP');
      await expect(current).toContainText('Strzyżenie FP');
    }
    await client.goto(await confirmationLink(salon.clientEmail));
    await expect(client.getByTestId('visit-products').getByRole('listitem')).toContainText(wax);
    await client.getByRole('button', { name: 'Odwołaj wizytę' }).click();
    await client.getByRole('button', { name: 'Tak, odwołaj' }).click();
    await expect(client.getByTestId('move-products').getByRole('listitem')).toContainText(wax);
    for (const viewer of [master, desk]) {
      const event = await calendar(viewer, date);
      await viewer.getByLabel('Pokaż odwołane').check();
      await event.click();
      const cancelled = viewer.getByRole('dialog');
      await expect(cancelled.getByText('Odwołana', { exact: true }).first()).toBeVisible();
      await expect(cancelled.getByTestId('visit-to-hand')).toHaveCount(0);
    }
    const guard = await request.get(`${salon.base}/cancellation-guard/clients`, {
      headers: salon.owner,
    });
    await expect(guard).toBeOK();
    expect((await guard.json()).items).toMatchObject([
      { lateCancellations: 1, reasons: ['late_cancel'] },
    ]);
  } finally {
    await master.close();
    await desk.close();
  }
});
