import { randomUUID } from 'node:crypto';
import type { Location } from '@beauty/api-client';
import { expect, test } from '@playwright/test';
import { addDays, formatDay } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { waitForEmail } from './mailpit';

test.use({ extraHTTPHeaders: freshAddress(), viewport: { width: 320, height: 844 } });

test('guest books without remembering contacts, then retries a signed-in booking with another specialist', async ({
  page,
  request,
  browser,
}) => {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const locations = await request.get(salon.base + '/locations', { headers });
  await expect(locations).toBeOK();
  const [location] = (await locations.json()) as Location[];
  const path = salon.base + '/locations/' + location!.id;
  const enabled = await request.patch(path, {
    headers,
    data: {
      version: location!.version,
      onlineBookingEnabled: true,
      bookingTerms: 'Regulamin rezerwacji F015.',
      privacyPolicy: 'Polityka prywatności F015.',
    },
  });
  await expect(enabled).toBeOK();
  const { version } = (await enabled.json()) as Location;
  try {
    const day = addDays(salon.today, 8);
    const email = 'f015-' + randomUUID() + '@example.com';
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    async function choose(staff: RegExp, time: string) {
      await page.goto('/pl/b/' + location!.slug);
      await page.addStyleTag({ content: 'html {font-size: 200% !important}' });
      await page.getByRole('button', { name: /EJ Cut/ }).click();
      await page.getByRole('button', { name: staff }).click();
      await button(formatDay(day, 'pl-PL')).click();
      await button(time).click();
    }
    await choose(/EJ Staff/, '10:00');
    await page.getByLabel('Imię i nazwisko').fill('Jan Fila');
    await page.getByLabel('Telefon').fill('600 123 387');
    await page.getByLabel('E-mail').fill(email);
    await expect(page.getByLabel(/Zapamiętaj mnie/)).not.toBeChecked();
    const terms = page.getByLabel(/Akceptuję regulamin rezerwacji/);
    await terms.check();
    await button('Wyślij kod').click();
    const mail = await waitForEmail(email, /Kod potwierdzenia/);
    await page.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
    const confirm = button('Potwierdź wizytę');
    await confirm.click();
    const done = page.getByRole('heading', { name: 'Do zobaczenia!' });
    await expect(done).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('bp_booking_contact'))).toBeNull();

    await choose(/EJ Colleague/, '14:00');
    await expect(page.getByTestId('signed-in-as')).toContainText(email);
    await expect(page.getByLabel('E-mail')).not.toBeEditable();
    await expect(page.getByLabel('Imię i nazwisko')).toHaveValue('Jan Fila');
    await expect(page.getByLabel('Telefon')).toHaveValue('+48600123387');
    await expect(terms).not.toBeChecked();
    await terms.check();
    // Lose only the reply after the server has committed the second visit.
    await page.route(
      '**/v1/client/holds/*/confirm',
      async (route) => {
        const response = await route.fetch();
        await expect(response).toBeOK();
        await route.abort();
      },
      { times: 1 },
    );
    await confirm.click();
    await expect(page.locator('#details-action-error')).toBeVisible();
    await confirm.click();
    await expect(done).toBeVisible();
    await page.goto('/pl/c');
    const visits = page.getByRole('link', { name: /EJ Cut/ });
    await expect(visits).toHaveCount(2);
    await expect(visits.filter({ hasText: '10:00' })).toHaveCount(1);
    await expect(visits.filter({ hasText: '14:00' })).toHaveCount(1);

    for (const role of ['owner', 'staff'] as const) {
      const desk = await browser.newPage({
        viewport: { width: 1440, height: 900 },
        extraHTTPHeaders: freshAddress(),
      });
      try {
        const { refreshToken } = await salon.login(role);
        await expect(
          await desk.request.post('/v1/auth/refresh', {
            headers: { cookie: 'bp_refresh=' + refreshToken },
            data: {},
          }),
        ).toBeOK();
        await desk.goto('/pl/app/calendar?date=' + day);
        const events = desk.getByTestId('calendar-day').getByRole('button', { name: /Jan Fila/ });
        // The salon shares its calendar with staff, but not client contacts.
        await expect(events).toHaveCount(2);
        for (const time of ['10:00', '14:00']) {
          await events.filter({ hasText: time }).click();
          const details = desk.getByRole('dialog');
          await expect(details).toContainText('Jan Fila');
          if (role === 'staff') {
            await expect(details).toContainText('Kontakt widoczny tylko z uprawnieniem');
            await expect(details).not.toContainText(email);
            await expect(details).not.toContainText(/600\s*123\s*387/);
          } else {
            await expect(details).toContainText(email);
          }
          await desk.keyboard.press('Escape');
          await expect(details).toBeHidden();
        }
      } finally {
        await desk.close();
      }
    }
  } finally {
    await expect(
      await request.patch(path, { headers, data: { version, onlineBookingEnabled: false } }),
    ).toBeOK();
  }
});
