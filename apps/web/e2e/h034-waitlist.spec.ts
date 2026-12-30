import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
  type Route,
} from '@playwright/test';
import { freshAddress } from './addresses';
import { listTo, waitForEmail } from './mailpit';

const PASSWORD = randomUUID();
const run = Date.now().toString(36);
const OWNER = `offer-owner-${run}@example.com`;
const ANNA = `offer-anna-${run}@example.com`;

async function json<T>(res: APIResponse): Promise<T> {
  await expect(res).toBeOK();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function verifiedUser(api: APIRequestContext, email: string, name: string) {
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, name },
    }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  expect(token, 'verification link').toBeTruthy();
  await json(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  );
  const login = await json<{ accessToken: string }>(
    // From an address of its own: sign-ins are limited per address (30 in 15 minutes).
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  return { Authorization: `Bearer ${login.accessToken}` };
}

async function openOffer(page: Page, token: string) {
  await page.goto(`/pl/wo/${token}`);
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  await expect(page.getByRole('status')).toContainText('Trzymamy go dla Ciebie');
  await expect(page.getByText(/10:00 · 45/)).toBeVisible();
}

test.use({ viewport: { width: 320, height: 800 } });

test('H034: a declined time goes to the next client and only they can book it in a race', async ({
  page,
  context,
  browser,
  request,
}) => {
  // The server checks the queue once a minute, both after cancellation and after refusal.
  test.setTimeout(180_000);
  const owner = await verifiedUser(request, OWNER, 'Aleksander Owner');
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', {
      headers: owner,
      data: { name: 'GESTALT', country: 'PL' },
    }),
  );
  const location = await json<{ id: string; slug: string; version: number }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: `Lista ${run}`,
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        country: 'PL',
        postalCode: '01-233',
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
  await json(
    await request.patch(base, {
      headers: owner,
      data: {
        version: location.version,
        onlineBookingEnabled: true,
        waitlistHoldMinutes: 15,
        bookingTerms: '# Regulamin rezerwacji\n\nRezerwacja jest bezpłatna.',
        privacyPolicy: '# Polityka prywatności\n\nAdministratorem danych jest GESTALT.',
      },
    }),
  );
  const service = await json<{ id: string }>(
    await request.post(`${base}/services`, {
      headers: owner,
      data: { name: 'Strzyżenie męskie', durationMinutes: 45, priceGrosze: 9000 },
    }),
  );
  const staff = await json<{ id: string }>(
    await request.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Kasia', serviceIds: [service.id] },
    }),
  );
  // One visit fits a day: 10:00–10:45.
  await json(
    await request.put(`${base}/staff/${staff.id}/working-hours`, {
      headers: owner,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '10:00', end: '10:45' }],
        })),
      },
    }),
  );
  // The day after tomorrow is full.
  const free = await json<{ slots: { start: string; date: string }[] }>(
    await request.get(`/v1/public/locations/${location.slug}/availability`, {
      params: {
        serviceId: service.id,
        from: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
        to: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
      },
    }),
  );
  expect(free.slots).toHaveLength(1);
  const taken = free.slots[0]!;
  const visit = await json<{ id: string; version: number }>(
    await request.post(`${base}/appointments`, {
      headers: owner,
      data: {
        serviceId: service.id,
        staffId: staff.id,
        start: taken.start,
        customer: { name: 'Jan Nowak', phone: '+48600000001' },
      },
    }),
  );

  const bob = `offer-bob-${run}@example.com`;
  for (const [name, email] of [
    ['Anna Kowalska', ANNA],
    ['Bob Nowak', bob],
  ]) {
    const joined = await json<{ status: string }>(
      await request.post(`/v1/public/locations/${location.slug}/waitlist`, {
        headers: freshAddress(),
        data: {
          serviceId: service.id,
          staffId: staff.id,
          date: taken.date,
          name,
          email,
          acceptTerms: true,
        },
      }),
    );
    expect(joined.status).toBe('waiting');
  }
  await json(
    await request.post(`${base}/appointments/${visit.id}/cancel`, {
      headers: owner,
      data: { version: visit.version, reason: 'Choroba' },
    }),
  );

  const subject = /Termin czeka na Ciebie/;
  async function offerFor(email: string) {
    const mail = await waitForEmail(email, subject, 80_000);
    const token = /\/pl\/wo\/([\w-]+)/.exec(mail.text)?.[1];
    expect(token).toBeTruthy();
    return token!;
  }
  // Hold the outgoing request, not the response. Returning to an idle tab after
  // declining would refresh its offer and remove the button before the race.
  async function pendingAcceptance(tab: Page, phone: string) {
    await tab.getByLabel('Telefon').fill(phone);
    let capture!: (route: Route) => void;
    const pending = new Promise<Route>((resolve) => {
      capture = resolve;
    });
    await tab.route('**/waitlist-offers/*/accept', capture, { times: 1 });
    await tab.getByRole('button', { name: 'Biorę ten termin' }).click();
    return pending;
  }
  const first = await offerFor(ANNA);
  const stale = await context.newPage();
  await Promise.all([openOffer(page, first), openOffer(stale, first)]);
  const delayed = await pendingAcceptance(stale, '+48600111222');
  expect((await listTo(bob)).filter((m) => subject.test(m.Subject))).toHaveLength(0);
  await page.getByRole('button', { name: 'Nie, dziękuję' }).click();
  await expect(page.getByRole('status')).toContainText('Odmówiono');

  const second = await offerFor(bob);
  const next = await browser.newPage({
    viewport: { width: 320, height: 800 },
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
  });
  await openOffer(next, second);
  const active = await pendingAcceptance(next, '+48600333444');
  const [old, current] = await Promise.all([
    stale.waitForResponse(delayed.request().url()),
    next.waitForResponse(active.request().url()),
    delayed.continue(),
    active.continue(),
  ]);
  expect(old.status()).toBe(410);
  expect(await old.json()).toMatchObject({ error: { code: 'OFFER_GONE' } });
  expect(current.status()).toBe(200);
  await expect(next.getByRole('status')).toContainText('Wizyta zarezerwowana');
  await next.close();

  const calendar = await json<{
    appointments: { start: string; status: string; customer: { name: string } | null }[];
  }>(
    await request.get(`${base}/calendar`, {
      headers: owner,
      params: { from: taken.date, to: taken.date },
    }),
  );
  expect(calendar.appointments.filter((a) => a.status === 'confirmed')).toMatchObject([
    { start: taken.start, customer: { name: 'Bob Nowak' } },
  ]);
});
