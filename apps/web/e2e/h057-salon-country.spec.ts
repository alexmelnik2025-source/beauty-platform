import { expect, test, type APIResponse } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { freshAddress } from './addresses';
import { clearTestMarkets, enableTestMarket } from './location-countries';
import { waitForEmail } from './mailpit';

test.use({ timezoneId: 'America/Los_Angeles', viewport: { width: 320, height: 844 } });
test.afterEach(clearTestMarkets);

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

test('Istanbul booking keeps the local phone, time and lira price through the paid report', async ({
  page,
  request,
}) => {
  enableTestMarket('TR');
  const run = randomUUID();
  const email = `owner-${run}@example.com`;
  const client = `client-${run}@example.com`;
  const password = randomUUID();
  await json(
    await request.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password, name: 'Emre Kaya' },
    }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]!);
  await json(await request.post('/v1/auth/verify-email', { data: { token } }));
  const login = await json<{ accessToken: string }>(
    await request.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password, clientType: 'mobile' },
    }),
  );
  const headers = { Authorization: `Bearer ${login.accessToken}` };
  const post = async <T>(path: string, data: object) =>
    json<T>(await request.post(path, { headers, data }));
  const org = await post<{ id: string }>('/v1/organizations', { name: 'H057', country: 'TR' });
  const locations = `/v1/organizations/${org.id}/locations`;
  const salon = await post<{ id: string; slug: string; version: number }>(locations, {
    name: 'H057 Istanbul',
    country: 'TR',
    city: 'Istanbul',
    addressLine: 'Moda Cd. 1',
    postalCode: '34710',
  });
  expect(salon).toMatchObject({ currency: 'TRY', timezone: 'Europe/Istanbul' });
  const base = `${locations}/${salon.id}`;
  await json(
    await request.patch(base, {
      headers,
      data: {
        version: salon.version,
        onlineBookingEnabled: true,
        bookingTerms:
          '# Regulamin rezerwacji\n\nRezerwacja jest bezpłatna. Zmiany do 2 godzin przed wizytą.',
        privacyPolicy: '# Polityka prywatności\n\nAdministratorem danych jest salon H057 Istanbul.',
      },
    }),
  );
  const service = await post<{ id: string }>(`${base}/services`, {
    name: 'Strzyżenie',
    priceGrosze: 12345,
    durationMinutes: 30,
    bufferMinutes: 0,
  });
  const staff = await post<{ id: string }>(`${base}/staff`, {
    displayName: 'Deniz',
    serviceIds: [service.id],
  });
  await json(
    await request.put(`${base}/staff/${staff.id}/working-hours`, {
      headers,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '00:30', end: '01:00' }],
        })),
      },
    }),
  );

  // 00:30 in Istanbul falls on the previous date in both UTC and the browser.
  const price = /^123,45\s*(TRY|₺)/;
  await page.goto(`/pl/b/${salon.slug}`);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  const cut = page.getByRole('button', { name: /Strzyżenie/ });
  await expect(cut.locator('.c-price')).toHaveText(price);
  await cut.click();
  await page.getByRole('button', { name: /Deniz/ }).click();
  await page.locator('.times button').filter({ hasText: '00:30' }).click();
  await expect(page.getByLabel('Kod kraju')).toHaveValue('TR');
  await expect(page.getByLabel('Telefon')).toHaveValue('+90 ');
  await page.getByLabel('Imię i nazwisko').fill('Ada Test');
  await page.getByLabel('Telefon').fill('0532 123 45 67');
  await page.getByLabel('E-mail').fill(client);
  await page.getByLabel(/Akceptuję regulamin rezerwacji/).check();
  await page.getByRole('button', { name: 'Wyślij kod' }).click();
  const codeMail = await waitForEmail(client, /Kod potwierdzenia/);
  await page.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(codeMail.text)![1]!);
  await page.getByRole('button', { name: 'Potwierdź wizytę' }).click();
  await expect(page.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();

  const now = Date.now();
  const day = (offset: number) => new Date(now + offset * 86_400_000).toISOString().slice(0, 10);
  const calendar = await json<{
    appointments: { id: string; version: number; date: string; start: string }[];
  }>(await request.get(`${base}/calendar`, { headers, params: { from: day(0), to: day(4) } }));
  expect(calendar).toMatchObject({ location: { currency: 'TRY', timezone: 'Europe/Istanbul' } });
  expect(calendar.appointments).toHaveLength(1);
  const visit = calendar.appointments[0]!;
  expect(visit).toMatchObject({
    status: 'confirmed',
    priceGrosze: 12345,
    time: '00:30',
    customer: { phone: '+905321234567', name: 'Ada Test' },
  });
  expect(Date.parse(visit.start)).toBe(Date.parse(visit.date + 'T00:30:00+03:00'));

  // Keep the booked wall time, but move the visit into the past so it can be paid.
  const url = process.env.DATABASE_URL!.split('?')[0]!;
  if (!new URL(url).pathname.endsWith('_e2e')) throw new Error('Use an isolated e2e database');
  const date = day(-1);
  const days = (Date.parse(visit.date) - Date.parse(date)) / 86_400_000;
  execFileSync(
    'psql',
    [url, '-X', '-v', 'ON_ERROR_STOP=1', '-v', 'visit=' + visit.id, '-v', 'days=' + days],
    {
      input: `
    UPDATE appointment SET start_at=start_at - :days * interval '24 hours',
    end_at=end_at - :days * interval '24 hours', blocked_until=blocked_until - :days * interval '24 hours'
    WHERE id=:'visit';`,
    },
  );
  const path = `${base}/appointments/${visit.id}`;
  const completed = await post<{ version: number }>(path + '/status', {
    version: visit.version,
    status: 'completed',
  });
  await post(path + '/payment', { version: completed.version, paid: true });
  const report = await json(
    await request.get(`${base}/reports/day-net`, { headers, params: { date } }),
  );
  expect(report).toMatchObject({ date, currency: 'TRY', revenueGrosze: 12345 });

  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Hasło').fill(password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/pl\/app\/calendar/);
  await page.goto('/pl/app/reports');
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  await page.getByRole('button', { name: 'Ostatnie 30 dni' }).click();
  const revenue = page.getByTestId('report-totals').locator('.stat').first();
  await expect(revenue).toContainText('opłacone wizyty: 1');
  await expect(revenue.locator('b')).toContainText(price);
});
