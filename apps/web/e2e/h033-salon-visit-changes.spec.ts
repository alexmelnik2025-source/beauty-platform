import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { addDays, formatDay, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

test.use({ viewport: { width: 1440, height: 1000 }, extraHTTPHeaders: freshAddress() });

test('H033: My visits follows a salon move and cancellation of the same visit', async ({
  page: owner,
  browser,
}) => {
  const salon: {
    organizationId: string;
    locationId: string;
    staffId: string;
    serviceId: string;
    email: string;
    today: string;
  } = JSON.parse(
    execFileSync(process.execPath, [resolve('../api/scripts/demo-gestalt/index.mjs'), '--e2e'], {
      encoding: 'utf8',
    }),
  );
  const base = `/v1/organizations/${salon.organizationId}/locations/${salon.locationId}`;
  await expect(
    await owner.request.post('/v1/auth/code', { data: { email: salon.email } }),
  ).toBeOK();
  const mail = await waitForEmail(salon.email, /Kod logowania do aplikacji salonu/);
  const login = await owner.request.post('/v1/auth/code/verify', {
    data: { email: salon.email, code: /Kod: (\d{6})/.exec(mail.text)![1] },
  });
  await expect(login).toBeOK();
  const headers = { Authorization: 'Bearer ' + (await login.json()).accessToken };
  const email = `h033-${randomUUID()}@example.invalid`;
  const day = addDays(salon.today, 8);
  const next = addDays(day, 1);
  const client = await browser.newPage({
    viewport: { width: 320, height: 844 },
    extraHTTPHeaders: freshAddress(),
  });
  try {
    const booking = await owner.request.post(base + '/appointments', {
      headers,
      data: {
        serviceId: salon.serviceId,
        staffId: salon.staffId,
        start: new Date(zonedToInstant(day, 660, 'Europe/Warsaw')).toISOString(),
        customer: { name: 'Mira H033', email, phone: '+12025550199' },
      },
    });
    await expect(booking).toBeOK();
    const { id } = await booking.json();
    const visit = client.locator(`a[href="/pl/c/${id}"]`);
    const original = '11:00 · ' + formatDay(day, 'pl-PL', { short: true });
    const moved = '14:30 · ' + formatDay(next, 'pl-PL', { short: true });

    async function openVisits() {
      await client.goto('/pl/c');
      await client.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    }

    await openVisits();
    await client.locator('input[type="email"]').fill(email);
    await client.getByRole('button', { name: 'Wyślij kod' }).click();
    const code = await waitForEmail(email, /Kod logowania do Twoich wizyt/);
    await client.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(code.text)![1]!);
    await client.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(visit).toBeVisible();
    await expect(visit).toContainText(original);

    await owner.goto('/pl/app/calendar?date=' + day);
    await owner
      .getByTestId('calendar-day')
      .getByRole('button', { name: /Mira H033/ })
      .click();
    const card = owner.getByRole('dialog');
    await card.getByRole('button', { name: 'Przenieś', exact: true }).click();
    await card.locator('#visit-moveDate').fill(next);
    await card.locator('#visit-moveTime').fill('14:30');
    await card.getByRole('button', { name: 'Przenieś wizytę' }).click();
    await expect(card).toContainText('14:30');

    await openVisits();
    await expect(visit).toBeVisible();
    await expect(visit).toContainText(moved);
    await expect(client.getByText(original)).toHaveCount(0);

    await card.getByRole('button', { name: 'Odwołaj wizytę' }).click();
    await card.getByLabel('Powód odwołania').fill('Choroba');
    await card.getByRole('button', { name: 'Odwołaj', exact: true }).click();
    await expect(card).toContainText('Odwołana');

    await openVisits();
    await expect(client.getByText('Nie masz zaplanowanych wizyt.')).toBeVisible();
    await expect(visit).toHaveCount(0);
    await client.getByRole('button', { name: 'Historia', exact: true }).click();
    await expect(visit).toBeVisible();
    await expect(visit).toContainText(moved);
    await expect(visit).toContainText('Odwołana');
  } finally {
    await client.close();
    await expect(
      await owner.request.patch(base, {
        headers,
        data: { version: 1, onlineBookingEnabled: false },
      }),
    ).toBeOK();
  }
});
