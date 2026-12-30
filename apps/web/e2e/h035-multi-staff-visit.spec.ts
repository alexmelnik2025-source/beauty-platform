import { randomUUID } from 'node:crypto';
import type { Appointment } from '@beauty/api-client';
import { expect, test, type APIResponse } from '@playwright/test';
import { addDays, todayIn, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test.use({ viewport: { width: 320, height: 800 }, extraHTTPHeaders: freshAddress() });

test('one salon visit with back-to-back specialists: client history and owner payouts', async ({
  page,
  request,
}) => {
  const account = { email: `h035-owner-${randomUUID()}@example.com`, password: randomUUID() };
  await expect(
    await request.post('/v1/auth/register', {
      data: { ...account, name: 'Anna Owner' },
    }),
  ).toBeOK();
  const mail = await waitForEmail(account.email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  expect(token).toBeTruthy();
  await expect(
    await request.post('/v1/auth/verify-email', {
      data: { token: decodeURIComponent(token!) },
    }),
  ).toBeOK();
  const login = await json<{ accessToken: string; refreshToken: string }>(
    await request.post('/v1/auth/login', {
      data: { ...account, clientType: 'mobile' },
    }),
  );
  const headers = { Authorization: 'Bearer ' + login.accessToken };
  const create = (path: string, data: object) =>
    request.post(path, { headers, data }).then(json<{ id: string }>);
  const org = await create('/v1/organizations', { name: 'Studio H035' });
  const locations = `/v1/organizations/${org.id}/locations`;
  const location = await create(locations, {
    name: 'Studio H035',
    city: 'Warszawa',
    addressLine: 'Testowa 35',
    postalCode: '00-001',
  });
  const base = `${locations}/${location.id}`;
  const zone = 'Europe/Warsaw';
  const date = addDays(todayIn(zone), -1);
  const at = (minute: number) => new Date(zonedToInstant(date, minute, zone)).toISOString();
  const customer = {
    name: 'Jan Kowalski',
    phone: '+48600000035',
    email: `h035-client-${randomUUID()}@example.com`,
  };

  // Each appointment has one specialist. Record both parts of the same customer's visit.
  async function record(
    name: string,
    displayName: string,
    start: string,
    durationMinutes: number,
    priceGrosze: number,
    commissionPercent: number,
  ) {
    const service = await create(base + '/services', {
      name,
      durationMinutes,
      priceGrosze,
      bufferMinutes: 0,
    });
    const staff = await create(base + '/staff', { displayName, serviceIds: [service.id] });
    await expect(
      await request.put(`${base}/reports/commissions/${staff.id}`, {
        headers,
        data: { commissionPercent },
      }),
    ).toBeOK();
    return json<Appointment>(
      await request.post(base + '/appointments', {
        headers,
        data: {
          staffId: staff.id,
          serviceId: service.id,
          start,
          customer,
          alreadyHappened: true,
          allowOutsideHours: true,
          paid: true,
          paymentMethod: 'card',
        },
      }),
    );
  }
  const cut = await record('Strzyżenie', 'Kasia', at(10 * 60), 45, 8000, 45.5);
  const beard = await record('Broda', 'Marek', at(10 * 60 + 45), 30, 5000, 30);
  expect(cut.customer?.id).toBeTruthy();
  expect(beard.customer?.id).toBe(cut.customer?.id);
  expect(cut.end).toBe(beard.start);
  expect(beard.end).toBe(at(11 * 60 + 15));

  await page.goto('/pl/c');
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  await page.getByLabel('E-mail').fill(customer.email);
  await page.getByRole('button', { name: 'Wyślij kod' }).click();
  const code = await waitForEmail(customer.email, /Kod logowania do Twoich wizyt/);
  await page.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(code.text)![1]!);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.getByRole('button', { name: 'Historia', exact: true }).click();
  const row = (id: string) => page.locator(`a[href="/pl/c/${id}"]`);
  await expect(row(cut.id)).toContainText(/10:00.*Strzyżenie · Kasia · 80,00\s*zł/s);
  await expect(row(beard.id)).toContainText(/10:45.*Broda · Marek · 50,00\s*zł/s);

  await expect(
    await page.request.post('/v1/auth/refresh', {
      headers: { cookie: 'bp_refresh=' + login.refreshToken },
      data: {},
    }),
  ).toBeOK();
  await page.goto('/pl/app/reports');
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  await page.getByRole('button', { name: 'Ostatnie 30 dni', exact: true }).click();
  await expect(page.getByTestId('report-turnover')).toHaveText(/130,00\s*zł/);
  const payouts = page.getByTestId('report-payouts').getByRole('listitem');
  await expect(payouts).toHaveCount(2);
  await expect(payouts.filter({ hasText: 'Kasia' })).toContainText(/45,5% = 36,40\s*zł/);
  await expect(payouts.filter({ hasText: 'Marek' })).toContainText(/30% = 15,00\s*zł/);
  await expect(page.getByTestId('report-team-payouts')).toHaveText(/51,40\s*zł/);
});
