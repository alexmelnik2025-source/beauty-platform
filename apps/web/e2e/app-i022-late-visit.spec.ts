import { randomUUID } from 'node:crypto';
import type { Location } from '@beauty/api-client';
import { expect, test, type Page, type Locator } from '@playwright/test';
import { addDays } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { signInForBooking } from './booking-account';
import { seedBusinessLocale } from './business-locale';
import { serveApp } from './mobile-app';

const phone = {
  viewport: { width: 320, height: 844 },
  isMobile: true,
  locale: 'pl-PL',
  timezoneId: 'Europe/Warsaw',
};
test.use({
  ...phone,
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  extraHTTPHeaders: freshAddress(),
});

async function open(page: Page, url: string) {
  await page.goto(url);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
}

async function shiftQuarter(page: Page, control: Locator) {
  await control.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = (await control.boundingBox())!;
  const x = box.x + 10,
    y = box.y + 5;
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/reschedule') && r.request().method() === 'POST',
  );
  await page.mouse.move(x, y);
  await page.mouse.down();
  // The default calendar scale is 1.2 pixels per minute.
  await page.mouse.move(x, y + 18, { steps: 5 });
  await page.mouse.up();
  expect((await saved).ok()).toBe(true);
}

test('I022: a late client, a longer visit and a later start for the next client', async ({
  page: client,
  browser,
  request,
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
      bookingTerms: 'I022',
      privacyPolicy: 'I022',
    },
  });
  await expect(enabled).toBeOK();
  const { version } = await enabled.json();
  const business = await serveApp('mobile-business');
  const mobile = await serveApp('mobile-client');
  const staff = await browser.newPage({ ...phone, extraHTTPHeaders: freshAddress() });
  const owner = await browser.newPage({ ...phone, extraHTTPHeaders: freshAddress() });
  try {
    // The fixture books the next client at 10 UTC tomorrow, including on DST weekends.
    const day = addDays(salon.today, 1);
    const next = Date.parse(day + 'T10:00:00Z');
    const clock = (minutes: number) =>
      new Date(next + minutes * 60000).toLocaleTimeString('pl-PL', {
        timeZone: phone.timezoneId,
        hour: '2-digit',
        minute: '2-digit',
      });
    const start = clock(-45);
    const button = (name: string | RegExp) => client.getByRole('button', { name, exact: true });
    await open(client, mobile.url + '/pl/b/' + location!.slug);
    await button('Umów wizytę').click();
    await signInForBooking(client, 'i022-' + randomUUID() + '@example.com');
    await button(/^EJ Cut,/).click();
    await button(/^EJ Staff(?:,|$)/).click();
    await button(start).click();
    await client.getByLabel('Imię i nazwisko').fill('Ola Testowa');
    await client.getByLabel('Telefon', { exact: true }).fill('600 300 422');
    await button('Dalej').click();
    await button('Pomiń').click();
    await button('Zarezerwuj').click();
    await expect(client.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();

    for (const [page, role] of [
      [staff, 'staff'],
      [owner, 'owner'],
    ] as const) {
      const { refreshToken } = await salon.login(role);
      await seedBusinessLocale(page);
      await page.addInitScript((token) => {
        const key = 'beauty.business.refreshToken';
        if (!localStorage.getItem(key)) localStorage.setItem(key, token);
      }, refreshToken);
    }
    const first = (page: Page) =>
      page.getByRole('button', { name: start + ' Ola Testowa · EJ Cut', exact: true });
    const second = (page: Page, time: string) =>
      page.getByRole('button', { name: time + ' EJ Own Client · EJ Cut', exact: true });
    async function check(duration: number, delay: number) {
      await Promise.all(
        [staff, owner].map(async (page) => {
          await open(page, business.url);
          await expect(first(page)).toContainText(start + '–' + clock(-45 + duration));
          await expect(second(page, clock(delay))).toContainText(
            clock(delay) + '–' + clock(delay + 30),
          );
          await expect(
            page.getByRole('button', { name: / EJ Own Client · EJ Cut( · .+)?$/ }),
          ).toHaveCount(1);
        }),
      );
      await open(client, mobile.url);
      await client.getByRole('tab', { name: 'Wizyty', exact: true }).click();
      await button(start + ' EJ Cut, ' + location!.name).click();
      const visits = client.getByRole('tabpanel', { name: 'Wizyty' });
      await expect(
        visits.getByRole('heading', { name: new RegExp('^' + start + ' ·') }),
      ).toBeVisible();
      await expect(
        visits.getByText('EJ Cut · EJ Staff · ' + duration + ' min', { exact: true }),
      ).toBeVisible();
    }
    async function at(offset: number) {
      for (const page of [client, staff, owner])
        await page.clock.setFixedTime(new Date(next + offset * 60000));
    }
    // Only device clocks advance here. The API test also advances server time.
    await at(-60);
    await check(30, 0);
    await at(-30);
    await check(30, 0);
    for (const page of [staff, owner])
      await expect(page.getByTestId('calendar-now-time')).toHaveText(clock(-30));
    const card = staff.getByTestId(/^calendar-visit-/).filter({ has: first(staff) });
    await expect(card.getByTestId(/^resize-/)).toBeVisible();
    await shiftQuarter(staff, card.getByTestId(/^resize-/));
    await expect(first(staff)).toContainText(start + '–' + clock(0));
    await check(45, 0);
    await shiftQuarter(owner, second(owner, clock(0)));
    await expect(second(owner, clock(15))).toContainText(clock(15) + '–' + clock(45));
    await check(45, 15);
  } finally {
    await staff.close();
    await owner.close();
    business.server.close();
    mobile.server.close();
    await expect(
      await request.patch(path, { headers, data: { version, onlineBookingEnabled: false } }),
    ).toBeOK();
  }
});
