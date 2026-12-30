import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { addDays, todayIn, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

const tz = 'Europe/Warsaw';
const password = randomUUID();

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

test('H040: salon payment earns cashback, cancellation releases the client’s 30% reservation', async ({
  page,
  request,
}) => {
  const database = (process.env.DATABASE_URL ?? '').split('?')[0]!;
  if (!new URL(database).pathname.endsWith('_e2e')) throw new Error('Use an isolated e2e database');
  const run = randomUUID();
  const ownerEmail = 'owner-' + run + '@example.com';
  const email = 'client-' + run + '@example.com';
  const owner = await account(request, ownerEmail, 'Owner H040');
  const org = await post<{ id: string }>(
    request,
    '/v1/organizations',
    { name: 'Salon H040' },
    owner,
  );
  const orgPath = '/v1/organizations/' + org.id;
  const location = await post<{ id: string; slug: string }>(
    request,
    orgPath + '/locations',
    {
      name: 'Salon H040 ' + run,
      addressLine: 'ul. Testowa 4',
      city: 'Warszawa',
      postalCode: '00-001',
      onlineBookingEnabled: true,
      bookingTerms: '# Regulamin rezerwacji\n\nPłatność w salonie.',
      privacyPolicy: '# Polityka prywatności\n\nAdministratorem jest Salon H040.',
    },
    owner,
  );
  const base = orgPath + '/locations/' + location.id;
  const service = await post<{ id: string }>(
    request,
    base + '/services',
    { name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 10000 },
    owner,
  );
  const staff = await post<{ id: string }>(
    request,
    base + '/staff',
    { displayName: 'Ola', serviceIds: [service.id] },
    owner,
  );
  await expect(
    await request.put(base + '/staff/' + staff.id + '/working-hours', {
      headers: owner,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '09:00', end: '18:00' }],
        })),
      },
    }),
  ).toBeOK();
  // Earn more than the cap. A zero threshold makes even the unreserved 10 zł usable.
  await expect(
    await request.put(orgPath + '/loyalty/program', {
      headers: owner,
      data: {
        version: 0,
        enabled: true,
        cashbackPercent: 40,
        spendPercent: 30,
        minimumBalanceGrosze: 0,
      },
    }),
  ).toBeOK();

  await expect(
    await request.post('/v1/client/auth/code', {
      headers: freshAddress(),
      data: { email, locale: 'pl' },
    }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Kod logowania/);
  const session = await post<{ token: string }>(request, '/v1/client/auth/verify', {
    email,
    code: /\b(\d{6})\b/.exec(mail.text)![1],
    clientType: 'mobile',
  });
  const client = { ...freshAddress(), Authorization: 'Bearer ' + session.token };
  const today = todayIn(tz);
  async function hold(date: string) {
    const start = new Date(zonedToInstant(date, 720, tz)).toISOString();
    const { holdId, holdToken } = await post<{ holdId: string; holdToken: string }>(
      request,
      '/v1/public/locations/' + location.slug + '/holds',
      { start, serviceId: service.id, staffId: staff.id },
      client,
    );
    const path = '/v1/client/holds/' + holdId;
    return {
      id: holdId,
      quote: () =>
        post<{ availableGrosze: number }>(request, path + '/bonus', { holdToken }, client),
      confirm: (bonusGrosze?: number) =>
        request.post(path + '/confirm', {
          headers: client,
          data: {
            holdToken,
            name: 'Anna H040',
            phone: '+48600100277',
            locale: 'pl',
            acceptTerms: true,
            bonusGrosze,
          },
        }),
    };
  }
  async function visit(id: string) {
    const response = await request.get('/v1/client/appointments/' + id, { headers: client });
    await expect(response).toBeOK();
    return response.json();
  }
  async function checkBalance() {
    const response = await request.get('/v1/client/loyalty', { headers: client });
    await expect(response).toBeOK();
    expect(await response.json()).toMatchObject({ items: [{ balance: 40, lifetimeEarned: 40 }] });
  }
  await expect(
    await page.request.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email: ownerEmail, password },
    }),
  ).toBeOK();
  async function openVisit(date: string) {
    await page.goto('/pl/app/calendar?date=' + date);
    await page
      .getByTestId('calendar-day')
      .getByRole('button', { name: /Anna H040/ })
      .click();
    return page.getByRole('dialog');
  }
  const first = await hold(addDays(today, 3));
  await expect(await first.confirm()).toBeOK();
  // Move only the first visit in time. Keep the real mobile booking and loyalty ledger.
  const yesterday = addDays(today, -1);
  const start = new Date(zonedToInstant(yesterday, 720, tz)).toISOString();
  expect(
    execFileSync(
      'psql',
      [
        database,
        '-XAtq',
        '-v',
        'ON_ERROR_STOP=1',
        '-v',
        'visit=' + first.id,
        '-v',
        'start=' + start,
      ],
      {
        encoding: 'utf8',
        input: `UPDATE appointment SET start_at=:'start'::timestamptz,
                 end_at=:'start'::timestamptz+(end_at-start_at),
                 blocked_until=:'start'::timestamptz+(blocked_until-start_at)
               WHERE id=:'visit'::uuid AND status='confirmed' RETURNING id;`,
      },
    ).trim(),
  ).toBe(first.id);
  const paid = await openVisit(yesterday);
  await paid.getByRole('button', { name: 'Przyszedł', exact: true }).click();
  await paid.getByRole('button', { name: 'Opłacono', exact: true }).click();
  await expect(paid.getByTestId('paid-chip')).toBeVisible();
  expect(await visit(first.id)).toMatchObject({
    status: 'completed',
    payment: { earnedBonusGrosze: 4000 },
  });
  await checkBalance();

  const date = addDays(today, 4);
  const next = await hold(date);
  expect(await next.quote()).toMatchObject({ availableGrosze: 3000 });
  const overLimit = await next.confirm(3001);
  expect(overLimit.status()).toBe(409);
  expect(await overLimit.json()).toMatchObject({ error: { code: 'LOYALTY_NOT_ENOUGH' } });
  await expect(await next.confirm(3000)).toBeOK();
  expect(await visit(next.id)).toMatchObject({ status: 'confirmed', reservedBonusGrosze: 3000 });
  const other = await hold(addDays(today, 5));
  expect(await other.quote()).toMatchObject({ availableGrosze: 1000 });

  const card = await openVisit(date);
  await card.getByRole('button', { name: 'Odwołaj wizytę' }).click();
  await card.getByLabel('Powód odwołania').fill('Na prośbę klientki');
  await card.getByRole('button', { name: 'Odwołaj', exact: true }).click();
  await expect(card.getByText('Odwołana', { exact: true }).first()).toBeVisible();
  const cancelled = await request.get(base + '/appointments/' + next.id, { headers: owner });
  await expect(cancelled).toBeOK();
  expect(await cancelled.json()).toMatchObject({ status: 'cancelled', cancelledBy: 'salon' });
  expect(await visit(next.id)).toMatchObject({
    status: 'cancelled',
    reservedBonusGrosze: 0,
    paidBonusGrosze: 0,
  });
  await checkBalance();
  expect(await other.quote()).toMatchObject({ availableGrosze: 3000 });
});
