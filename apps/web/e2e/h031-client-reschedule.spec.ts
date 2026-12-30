import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { addDays, formatDay, todayIn, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

const customer = 'Anna H031';
const password = randomUUID();
const tz = 'Europe/Warsaw';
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

async function setup(api: APIRequestContext, date: string) {
  const run = randomUUID();
  const ownerEmail = `h031-owner-${run}@example.com`;
  const staffEmail = `h031-staff-${run}@example.com`;
  const clientEmail = `h031-client-${run}@example.com`;
  const owner = await account(api, ownerEmail, 'H031 Owner');
  const staff = await account(api, staffEmail, 'Ola H031');
  const org = await post<{ id: string }>(api, '/v1/organizations', { name: 'Salon H031' }, owner);
  const orgPath = `/v1/organizations/${org.id}`;
  const location = await post<{ id: string; slug: string }>(
    api,
    `${orgPath}/locations`,
    {
      name: `Salon H031 ${run}`,
      addressLine: 'ul. Testowa 4',
      city: 'Warszawa',
      postalCode: '00-001',
      onlineBookingEnabled: true,
      bookingTerms: '# Regulamin rezerwacji\n\nPłatność w salonie.',
      privacyPolicy: '# Polityka prywatności\n\nAdministratorem jest Salon H031.',
    },
    owner,
  );
  const base = `${orgPath}/locations/${location.id}`;
  const service = await post<{ id: string }>(
    api,
    `${base}/services`,
    { name: 'Broda H031', durationMinutes: 30, priceGrosze: 5500 },
    owner,
  );

  const profile = await post<{ id: string }>(
    api,
    `${base}/staff`,
    { displayName: 'Ola H031', serviceIds: [service.id] },
    owner,
  );
  await expect(
    await api.put(`${base}/staff/${profile.id}/working-hours`, {
      headers: owner,
      data: { days },
    }),
  ).toBeOK();
  await post(
    api,
    `${orgPath}/invitations`,
    { email: staffEmail, role: 'staff', locationIds: [location.id], staffMemberId: profile.id },
    owner,
  );
  const invitation = await waitForEmail(staffEmail, /Zaproszenie/);
  await post(
    api,
    `/v1/invitations/${/\/invite\/(\S+)/.exec(invitation.text)![1]}/accept`,
    {},
    staff,
  );
  const start = new Date(zonedToInstant(date, 12 * 60, tz));
  const visit = await post<{ id: string }>(
    api,
    `${base}/appointments`,
    {
      staffId: profile.id,
      serviceId: service.id,
      start: start.toISOString(),
      customer: { name: customer, phone: '+48600100277', email: clientEmail },
    },
    owner,
  );
  return {
    clientEmail,
    staffEmail,
    slug: location.slug,
    staffId: profile.id,
    serviceId: service.id,
    visitId: visit.id,
  };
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
  return grid.getByRole('button', { name: new RegExp(customer) });
}

function mailTime(date: string, time: string) {
  return `Termin: ${formatDay(date, 'pl-PL')} ${date.slice(0, 4)} ${time}`;
}

test('H031: client moves a visit and the specialist sees the change', async ({
  page: client,
  browser,
  request,
}) => {
  const oldDay = addDays(todayIn(tz), 4);
  const newDay = addDays(oldDay, 1);
  const { clientEmail, staffEmail, slug, staffId, serviceId, visitId } = await setup(
    request,
    oldDay,
  );
  const confirmation = await waitForEmail(clientEmail, /Wizyta potwierdzona/);
  expect(confirmation.text).toContain(mailTime(oldDay, '12:00'));
  const link = /\/pl\/m\/[\w-]+/.exec(confirmation.text)![0];

  async function slots() {
    const response = await request.get(`/v1/public/locations/${slug}/availability`, {
      headers: freshAddress(),
      params: { serviceId, staffId, from: oldDay, to: newDay },
    });
    await expect(response).toBeOK();
    const body = (await response.json()) as { slots: { date: string; time: string }[] };
    return body.slots.map((s) => s.date + ' ' + s.time);
  }
  const before = await slots();
  expect(before).not.toContain(oldDay + ' 12:00');
  expect(before).toContain(newDay + ' 14:00');

  const master = await browser.newPage({
    locale: 'pl-PL',
    timezoneId: tz,
    extraHTTPHeaders: freshAddress(),
  });
  try {
    await signIn(master, staffEmail);
    await expect(await calendar(master, oldDay)).toContainText('12:00');
    await client.goto(link);
    await client.getByRole('button', { name: 'Zmień termin' }).click();
    await client.getByRole('button', { name: formatDay(newDay, 'pl-PL'), exact: true }).click();
    await client.getByRole('button', { name: '14:00', exact: true }).click();
    const dialog = client.getByRole('alertdialog');
    await expect(dialog).toContainText('14:00');
    const moved = client.waitForResponse(
      (r) => r.url().endsWith('/reschedule') && r.request().method() === 'POST',
    );
    await dialog.getByRole('button', { name: 'Tak, przenieś' }).click();
    expect(await (await moved).json()).toMatchObject({ id: visitId, date: newDay, time: '14:00' });
    await expect(client.getByText('Termin zmieniony.')).toBeVisible();

    const after = await slots();
    expect(after).toContain(oldDay + ' 12:00');
    expect(after).not.toContain(newDay + ' 14:00');
    await expect(await calendar(master, oldDay)).toHaveCount(0);
    await expect(await calendar(master, newDay)).toContainText('14:00');

    await master.goto('/pl/app/notifications');
    const notices = master.getByRole('listitem').filter({ hasText: customer });
    await expect(notices.filter({ hasText: 'Nowa wizyta' })).toContainText(
      `12:00 · ${formatDay(oldDay, 'pl-PL', { short: true })} · Broda H031 · Ola H031`,
    );
    await expect(notices.filter({ hasText: 'Wizyta przeniesiona · przez klienta' })).toContainText(
      `14:00 · ${formatDay(newDay, 'pl-PL', { short: true })} · Broda H031 · Ola H031`,
    );
    const changed = await waitForEmail(clientEmail, /Termin wizyty zmieniony/);
    const staffNotice = await waitForEmail(staffEmail, /Klient zmienił termin wizyty/);
    for (const mail of [changed, staffNotice]) {
      expect(mail.text).toContain(mailTime(newDay, '14:00'));
    }
  } finally {
    await master.close();
  }
});
