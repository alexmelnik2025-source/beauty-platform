import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { addDays, todayIn } from '../../mobile-business/src/day';
import { freshAddress } from './addresses';
import { useAuditPreview } from './audit-business';
import { stepCalendarDay } from './calendar-day-navigation';
import { waitForEmail } from './mailpit';
import { openMessageRow } from './message-row';
import { openBusinessMenu } from './mobile-app';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 844 }, isMobile: true });

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

async function code(email: string, subject: RegExp) {
  const mail = await waitForEmail(email, subject);
  return /\b\d{6}\b/.exec(mail.text)![0];
}

async function salon(api: APIRequestContext, page: Page, priceGrosze: number) {
  const run = randomUUID();
  const email = 'owner-' + run + '@example.com';
  const address = freshAddress();
  const credentials = { email, password: randomUUID() };
  await expect(
    await api.post('/v1/auth/register', {
      headers: address,
      data: { ...credentials, name: 'Jan Nowak' },
    }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]!);
  await expect(
    await api.post('/v1/auth/verify-email', { headers: address, data: { token } }),
  ).toBeOK();
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: address,
      data: { ...credentials, clientType: 'mobile' },
    }),
  );
  const headers = { Authorization: 'Bearer ' + login.accessToken };
  const org = await json<{ id: string }>(
    await api.post('/v1/organizations', { headers, data: { name: 'Studio J025' } }),
  );
  const locations = '/v1/organizations/' + org.id + '/locations';
  const location = await json<{ id: string; slug: string; version: number }>(
    await api.post(locations, {
      headers,
      data: {
        name: 'Salon J025',
        addressLine: 'ul. Testowa 1',
        city: 'Warszawa',
        postalCode: '01-233',
      },
    }),
  );
  const base = locations + '/' + location.id;
  const service = await json<{ id: string; version: number }>(
    await api.post(base + '/services', {
      headers,
      data: { name: 'Strzyżenie', durationMinutes: 45, priceGrosze },
    }),
  );
  const staff = await json<{ id: string }>(
    await api.post(base + '/staff', {
      headers,
      data: { displayName: 'Kasia', serviceIds: [service.id] },
    }),
  );

  await page.setExtraHTTPHeaders(address);
  await page.goto(url());
  await page.getByLabel('E-mail lub telefon').fill(email);
  await page.getByRole('button', { name: 'Wyślij kod' }).click();
  await page
    .getByLabel('Kod', { exact: true })
    .fill(await code(email, /Kod logowania do aplikacji salonu/));
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  const sample = page.getByRole('tab', { name: 'Kalendarz', exact: true }).getByText('Kalendarz');
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  expect(await page.evaluate(() => innerWidth)).toBe(320);
  return { headers, base, location, service, staffId: staff.id, run };
}

test('J025: read a booking notification and remove only the waiting client without a phone or preferred specialist', async ({
  page,
  request,
}) => {
  const { headers, base, location, service, staffId, run } = await salon(request, page, 9000);
  const bell = page.getByRole('button', { name: /^Powiadomienia( \(\d+\))?$/ });
  const back = page.getByRole('button', { name: '‹ Wróć', exact: true });
  await bell.click();
  await expect(page.getByText('Nie ma powiadomień w tym salonie.')).toBeVisible();
  await back.click();
  await page.getByTestId('calendar-summary-action').click();
  await expect(page.getByRole('button', { name: '0 · na liście oczekujących' })).toBeVisible();
  await page.getByTestId('day-summary-back').click();

  await expect(
    await request.patch(base, {
      headers,
      data: {
        version: location.version,
        onlineBookingEnabled: true,
        bookingTerms: '# Regulamin rezerwacji\n\nRezerwacja jest bezpłatna.',
        privacyPolicy: '# Polityka prywatności\n\nAdministratorem danych jest Studio J025.',
      },
    }),
  ).toBeOK();
  await expect(
    await request.put(base + '/staff/' + staffId + '/working-hours', {
      headers,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '10:00', end: '10:45' }],
        })),
      },
    }),
  ).toBeOK();
  const date = addDays(todayIn('Europe/Warsaw'), 2);
  const publicPath = '/v1/public/locations/' + location.slug;
  const serviceId = service.id;
  const { slots } = await json<{ slots: { start: string }[] }>(
    await request.get(publicPath + '/availability', {
      params: { serviceId, staffId, from: date, to: date },
    }),
  );
  expect(slots).toHaveLength(1);
  const client = freshAddress();
  const { holdId, holdToken } = await json<{ holdId: string; holdToken: string }>(
    await request.post(publicPath + '/holds', {
      headers: client,
      data: { serviceId, staffId, start: slots[0]!.start },
    }),
  );
  const hold = '/v1/public/holds/' + holdId;
  const email = 'visit-' + run + '@example.com';
  await expect(
    await request.post(hold + '/code', {
      headers: client,
      data: {
        holdToken,
        name: 'Anna Kowalska',
        phone: '+48600300400',
        email,
        locale: 'pl',
        acceptTerms: true,
      },
    }),
  ).toBeOK();
  await expect(
    await request.post(hold + '/confirm', {
      headers: client,
      data: { holdToken, code: await code(email, /Kod potwierdzenia/) },
    }),
  ).toBeOK();
  await bell.click();
  await expect(
    page.getByRole('button', {
      name: /^Nowe: Nowa wizyta online, .*Anna Kowalska · Strzyżenie · Kasia/,
    }),
  ).toBeVisible();
  const readAll = page.getByRole('button', { name: 'Przeczytaj wszystkie' });
  await readAll.click();
  const read = page.getByRole('button', {
    name: /^Nowa wizyta online, .*Anna Kowalska · Strzyżenie · Kasia/,
  });
  await expect(read).toBeVisible();
  await back.click();
  await bell.click();
  await expect(read).toBeVisible();
  await expect(readAll).toBeHidden();
  await back.click();

  const longName = 'Aleksandra ' + 'Nowak-Kowalska '.repeat(5).trim();
  for (const person of [
    { name: 'Jan Test', email: 'jan-' + run + '@example.com', phone: '+48600111222', staffId },
    { name: longName, email: 'ola-' + run + '@example.com' },
  ]) {
    await expect(
      await request.post(publicPath + '/waitlist', {
        headers: freshAddress(),
        data: {
          ...person,
          serviceId,
          date,
          acceptTerms: true,
        },
      }),
    ).toBeOK();
  }
  await stepCalendarDay(page, 1);
  await stepCalendarDay(page, 1);
  await page.getByTestId('calendar-summary-action').click();
  await page.getByRole('button', { name: '2 · na liście oczekujących' }).click();
  await expect(page.getByText('Strzyżenie · dowolny specjalista')).toBeVisible();
  await expect(page.getByText('Strzyżenie · Kasia', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Usuń z listy: ' + longName, exact: true }).click();
  await page.getByRole('button', { name: 'Tak, usuń' }).click();
  await expect(page.getByText('Lista oczekujących (1)')).toBeVisible();
  await expect(page.getByText(longName, { exact: true })).toHaveCount(0);
  const list = await json<{ items: { name: string }[] }>(
    await request.get(base + '/waitlist', { headers, params: { from: date } }),
  );
  expect(list.items.map((item) => item.name)).toEqual(['Jan Test']);
});

test('J025: save a reminder and reply to a rating without text for a hidden free service', async ({
  page,
  request,
}) => {
  const { headers, base, service, staffId, run } = await salon(request, page, 0);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await openBusinessMenu(page, 'Wiadomości do klientów');
  await openMessageRow(page, 'Kilka godzin wcześniej');
  await expect(button('3 godz. przed')).toHaveAttribute('aria-pressed', 'true');
  await button('2 godz. przed').click();
  await button('Zapisz').click();
  await expect(page.getByText('Zapisano.')).toBeVisible();
  expect(await json(await request.get(base, { headers }))).toMatchObject({
    reminderHoursBefore: 2,
  });
  await button('‹ Wróć').click();

  await expect(
    await request.put(base + '/review-settings', {
      headers,
      data: { version: 0, enabled: true, requestHours: 2 },
    }),
  ).toBeOK();
  await openBusinessMenu(page, 'Opinie');
  await expect(page.getByText('Brak opinii.')).toBeVisible();
  await button('‹ Wróć').click();

  const email = 'review-' + run + '@example.com';
  const start = new Date(Date.now() - 2 * 3600000);
  start.setUTCMinutes(0, 0, 0);
  const visit = await json<{ id: string }>(
    await request.post(base + '/appointments', {
      headers,
      data: {
        serviceId: service.id,
        staffId,
        start: start.toISOString(),
        alreadyHappened: true,
        customer: { name: 'Marta Test', phone: '+48600555111', email },
      },
    }),
  );
  const address = freshAddress();
  await expect(
    await request.post('/v1/client/auth/code', { headers: address, data: { email, locale: 'pl' } }),
  ).toBeOK();
  const client = await json<{ token: string }>(
    await request.post('/v1/client/auth/verify', {
      headers: address,
      data: {
        email,
        code: await code(email, /Kod logowania/),
        clientType: 'mobile',
      },
    }),
  );
  const review = '/v1/client/appointments/' + visit.id + '/review';
  const clientHeaders = { Authorization: 'Bearer ' + client.token };
  await expect(await request.put(review, { headers: clientHeaders, data: { rating: 5 } })).toBeOK();
  await expect(
    await request.patch(base + '/services/' + service.id, {
      headers,
      data: { version: service.version, active: false },
    }),
  ).toBeOK();

  // The app reuses each review list for one minute, including an empty one.
  await page.clock.setFixedTime(new Date(Date.now() + 61_000));
  const refreshed = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === base + '/reviews',
  );
  await openBusinessMenu(page, 'Opinie');
  expect((await refreshed).ok()).toBe(true);
  await expect(page.getByText(/^Marta Test · Strzyżenie u Kasia · /)).toBeVisible();
  await button('Odpowiedz').click();
  const reply = 'Dziękujemy za ocenę!';
  await page.getByRole('textbox', { name: 'Odpowiedź salonu' }).fill(reply);
  await button('Opublikuj odpowiedź').click();
  await expect(page.getByText(reply, { exact: true })).toBeVisible();
  // The same words stand in the field before the reply is saved.
  await expect
    .poll(async () => json(await request.get(review, { headers: clientHeaders })))
    .toMatchObject({ review: { rating: 5, text: null, reply } });
});
