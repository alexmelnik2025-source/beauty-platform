import { openClientTab, openVisitsSignIn } from './client-tabs';
import { stepCalendarDay } from './calendar-day-navigation';
import { randomUUID } from 'node:crypto';
import type { BookingConfirmed, Location, Staff } from '@beauty/api-client';
import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { addDays, formatDay, todayIn } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

test.use({ extraHTTPHeaders: freshAddress() });

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function emailCode(email: string, subject: RegExp) {
  const mail = await waitForEmail(email, subject);
  return /\b(\d{6})\b/.exec(mail.text)![1]!;
}

async function confirm(page: Page, label = 'Potwierdź wizytę') {
  const result = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/confirm'),
  );
  await button(page, label).click();
  const response = await result;
  expect(response.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
  return (await response.json()) as BookingConfirmed;
}

let clientApp: Awaited<ReturnType<typeof serveApp>>;
let businessApp: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  clientApp = await serveApp('mobile-client');
  businessApp = await serveApp('mobile-business');
});
test.afterAll(() => {
  clientApp?.server.close();
  businessApp?.server.close();
});

test('HP: a web booking moves from both apps, is cancelled, and its slot can be booked again in the client app', async ({
  page: site,
  request,
  browser,
}) => {
  const phone = { viewport: { width: 390, height: 844 }, isMobile: true, locale: 'pl-PL' };
  const [salon, client, business, desk] = await Promise.all([
    createRoleSalon(request),
    browser.newPage({ ...phone, extraHTTPHeaders: freshAddress() }),
    browser.newPage({ ...phone, extraHTTPHeaders: freshAddress() }),
    browser.newPage({ locale: 'pl-PL', extraHTTPHeaders: freshAddress() }),
  ]);
  const owner = await salon.login('owner');
  const headers = { Authorization: 'Bearer ' + owner.accessToken };
  const [location] = await json<Location[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + location!.id;
  const staff = await json<Staff[]>(await request.get(base + '/staff', { headers }));
  const employee = staff.find((s) => s.userId)!;
  // The fixture works tomorrow and weekly thereafter. Use the following week for online changes.
  const day = addDays(salon.today, 8);
  const dayLabel = formatDay(day, 'pl-PL');
  const email = 'hp-client-' + randomUUID() + '@example.com';
  const customer = 'Anna HP';
  const calendar = '/pl/app/calendar?date=' + day;
  const event = desk.getByTestId('calendar-day').getByRole('button', { name: /Anna HP/ });
  const businessVisit = business.getByRole('button', { name: /Anna HP · EJ Cut$/ });
  const bookingPath =
    '/pl/b/' + location!.slug + '?service=' + employee.serviceIds[0] + '&staff=' + employee.id;

  const enabled = await json<Location>(
    await request.patch(base, {
      headers,
      data: {
        version: location!.version,
        onlineBookingEnabled: true,
        bookingTerms: 'Regulamin salonu HP.',
        privacyPolicy: 'Polityka prywatności salonu HP.',
      },
    }),
  );
  try {
    await site.goto(bookingPath);
    await button(site, dayLabel).click();
    await button(site, '10:00').click();
    await site.getByLabel('Imię i nazwisko').fill(customer);
    await site.getByLabel('Telefon').fill('600 123 398');
    await site.getByLabel('E-mail').fill(email);
    await site.getByLabel(/Akceptuję regulamin rezerwacji/).check();
    await Promise.all([
      site.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/code')),
      button(site, 'Wyślij kod').click(),
    ]);
    await site.getByLabel('Kod z e-maila').fill(await emailCode(email, /Kod potwierdzenia/));
    const first = await confirm(site);
    expect(first.appointment).toMatchObject({ date: day, time: '10:00', status: 'confirmed' });

    const row = client.getByRole('button', { name: /EJ Cut, Studio EJ/ });
    await Promise.all([
      (async () => {
        const deskLogin = await salon.login('owner');
        await expect(
          await desk.request.post('/v1/auth/refresh', {
            headers: { cookie: 'bp_refresh=' + deskLogin.refreshToken },
            data: {},
          }),
        ).toBeOK();
        await desk.goto(calendar);
        await expect(event).toContainText('10:00–10:30');
      })(),
      (async () => {
        await business.addInitScript(
          (token) => localStorage.setItem('beauty.business.refreshToken', token),
          owner.refreshToken,
        );
        await business.goto(businessApp.url);
        await expect(button(business, 'Dziś')).toBeVisible();
        for (let date = todayIn(location!.timezone); date < day; date = addDays(date, 1)) {
          await stepCalendarDay(business, 1);
        }
        await expect(businessVisit).toContainText('10:00');
      })(),
      (async () => {
        await client.goto(clientApp.url);
        await openVisitsSignIn(client);
        await client.getByLabel('E-mail', { exact: true }).fill(email);
        await Promise.all([
          client.waitForResponse(
            (r) => r.request().method() === 'POST' && r.url().endsWith('/client/auth/code'),
          ),
          button(client, 'Wyślij kod').click(),
        ]);
        await client
          .getByLabel('Kod z e-maila')
          .fill(await emailCode(email, /Kod logowania do Twoich wizyt/));
        await button(client, 'Zaloguj się').click();
        await expect(row).toHaveAccessibleName(/^10:00 /);
      })(),
    ]);
    await row.click();
    await button(client, 'Zmień termin').click();
    await button(client, dayLabel).click();
    await button(client, '11:00').click();
    await client.getByRole('alertdialog').getByRole('button', { name: 'Tak, przenieś' }).click();
    await expect(client.getByText('Termin zmieniony.')).toBeVisible();
    await Promise.all([desk.reload(), button(business, 'Odśwież').click()]);
    await expect(event).toContainText('11:00–11:30');
    await expect(businessVisit).toContainText('11:00');
    const emptyCoupons = business.waitForResponse('**/appointments/*/coupons');
    await businessVisit.click();
    await (await emptyCoupons).finished();
    await expect(business.getByText('Aktywne kupony (0)', { exact: true })).toHaveCount(0);
    await button(business, 'Przenieś').click();
    await button(business, '12:00').click();
    await button(business, 'Tak').click();
    await expect(business.getByRole('heading', { name: '12:00–12:30' })).toBeVisible();
    await Promise.all([desk.reload(), client.goto(clientApp.url)]);
    await openClientTab(client, 'visits');
    await expect(event).toContainText('12:00–12:30');
    await expect(row).toHaveAccessibleName(/^12:00 /);
    await row.click();
    await button(client, 'Odwołaj wizytę').click();
    await client.getByRole('alertdialog').getByRole('button', { name: 'Tak, odwołaj' }).click();
    await expect(client.getByText('Odwołana', { exact: true })).toBeVisible();
    await Promise.all([desk.reload(), button(business, '‹ Wróć').click()]);
    await Promise.all([
      desk.getByLabel('Pokaż odwołane').check(),
      button(business, 'Odśwież').click(),
    ]);
    await event.click();
    await expect(
      desk.getByRole('dialog').getByText('Odwołana', { exact: true }).first(),
    ).toBeVisible();
    await expect(business.getByText('Brak wizyt tego dnia.')).toBeVisible();

    await button(client, 'Umów ponownie').click();
    await button(client, dayLabel).click();
    await button(client, '12:00').click();
    await expect(client.getByText(/^Rezerwujemy na:/)).toContainText(customer);
    await expect(client.getByRole('checkbox', { name: /Akceptuję regulamin/ })).toHaveCount(0);
    await button(client, 'Dalej').click();
    await button(client, 'Pomiń').click();
    const second = await confirm(client, 'Zarezerwuj');
    expect(second.appointment.id).not.toBe(first.appointment.id);
    expect(second.appointment).toMatchObject({
      date: day,
      time: '12:00',
      status: 'confirmed',
      staff: { id: employee.id },
      service: { id: employee.serviceIds[0] },
    });
    await Promise.all([
      desk.goto(calendar),
      button(business, 'Odśwież').click(),
      site.goto('/pl/m/' + first.manageToken),
    ]);
    await desk.getByLabel('Pokaż odwołane').uncheck();
    await expect(event).toHaveCount(1);
    await expect(event).toContainText('12:00–12:30');
    await expect(businessVisit).toHaveCount(1);
    await expect(businessVisit).toContainText('12:00');
    await expect(site.locator('.summary').first()).toContainText('Odwołana');
  } finally {
    // Other specs count public salons. Withdraw only this test's salon from the catalogue.
    await expect(
      await request.patch(base, {
        headers,
        data: { version: enabled.version, onlineBookingEnabled: false },
      }),
    ).toBeOK();
    await Promise.all([client.close(), business.close(), desk.close()]);
  }
});
