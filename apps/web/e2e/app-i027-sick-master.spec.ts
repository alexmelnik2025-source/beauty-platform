import type { Location, Staff } from '@beauty/api-client';
import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { addDays, formatDay, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { stepCalendarDay } from './calendar-day-navigation';
import { openClientTab } from './client-tabs';
import { listTo, waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';
import { openWeek } from './calendar-panel';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  extraHTTPHeaders: freshAddress(),
  viewport: { width: 320, height: 844 },
  isMobile: true,
  locale: 'pl',
});

test('I027: a sick specialist’s day clears, each client gets only their own change', async ({
  browser,
  request,
  page: owner,
}) => {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const [location] = await json<Location[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  if (!location) throw new Error('Missing test location');
  const locationId = location.id;
  const base = salon.base + '/locations/' + locationId;
  const team = await json<Staff[]>(await request.get(base + '/staff', { headers }));
  const sick = team.find((s) => s.displayName === 'EJ Staff')!;
  const colleague = team.find((s) => s.displayName === 'EJ Colleague')!;
  // The fixture already has appointments tomorrow. Start with a separate working day.
  const day = addDays(salon.today, 2);
  const next = addDays(day, 1);
  const mailDate = (date: string) =>
    new Intl.DateTimeFormat('pl-PL', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(date));
  for (const person of [sick, colleague]) {
    await expect(
      await request.put(base + '/staff/' + person.id + '/working-hours', {
        headers,
        data: {
          days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
            weekday,
            intervals: [{ start: '09:00', end: '17:00' }],
          })),
        },
      }),
    ).toBeOK();
  }
  async function book(person: Staff, name: string, hour: number) {
    const email = 'i027-' + name.toLowerCase() + '-' + locationId + '@example.invalid';
    await expect(
      await request.post(base + '/appointments', {
        headers,
        data: {
          staffId: person.id,
          serviceId: person.serviceIds[0],
          start: new Date(zonedToInstant(day, hour * 60, 'Europe/Warsaw')).toISOString(),
          customer: { name, email, phone: '+120255501' + hour },
        },
      }),
    ).toBeOK();
    return email;
  }
  const moved = await book(sick, 'Mira', 11);
  const cancelled = await book(sick, 'Jan', 13);
  const unaffected = await book(colleague, 'Ewa', 15);
  const business = await serveApp('mobile-business');
  const client = await serveApp('mobile-client');
  const large = { content: '* { -webkit-text-size-adjust: 200% !important }' };
  const button = (page: Page, name: string | RegExp) =>
    page.getByRole('button', { name, exact: true });
  async function calendar(page: Page, role: 'staff' | 'owner') {
    const { refreshToken } = await salon.login(role);
    await seedBusinessLocale(page);
    await page.addInitScript(
      (token) => localStorage.setItem('beauty.business.refreshToken', token),
      refreshToken,
    );
    await page.clock.setFixedTime(new Date(day + 'T06:00:00Z'));
    await page.goto(business.url);
    await page.addStyleTag(large);
    await openWeek(page);
    await expect(page.getByTestId('week-' + day)).toBeVisible();
  }
  async function visits(email: string) {
    const address = freshAddress();
    await expect(
      await request.post('/v1/client/auth/code', {
        headers: address,
        data: { email, locale: 'pl' },
      }),
    ).toBeOK();
    const mail = await waitForEmail(email, /Kod logowania/);
    const { token } = await json<{ token: string }>(
      await request.post('/v1/client/auth/verify', {
        headers: address,
        data: { email, code: /\b(\d{6})\b/.exec(mail.text)![1], clientType: 'mobile' },
      }),
    );
    const page = await browser.newPage();
    pages.push(page);
    await page.addInitScript(
      (value) => localStorage.setItem('beauty.client.session', value),
      token,
    );
    return page;
  }
  async function checkVisit(page: Page, time: string, date: string, past = false) {
    await page.goto(client.url);
    await page.addStyleTag(large);
    await openClientTab(page, 'visits');
    const row = button(page, /EJ Cut, Studio EJ/);
    if (past) {
      await expect(page.getByText('Nie masz zaplanowanych wizyt.')).toBeVisible();
      await expect(row).toHaveCount(0);
      await page.getByRole('tab', { name: 'Minione' }).click();
      await expect(row).toContainText('Odwołana');
    }
    await expect(row).toHaveAccessibleName(new RegExp('^' + time + ' EJ Cut'));
    await expect(row).toContainText('EJ Staff');
    await row.click();
    await expect(
      page.getByText(formatDay(date, 'pl'), { exact: false }).filter({ visible: true }).first(),
    ).toBeVisible();
  }
  const staff = await browser.newPage();
  const pages = [staff];
  async function checkDay(page: Page, mira: boolean, jan: boolean) {
    await expect(button(page, /15:00 Ewa · EJ Cut/)).toBeVisible();
    await expect(button(page, /^\d\d:\d\d .* · EJ Cut( · .+)?$/)).toHaveCount(
      1 + Number(mira) + Number(jan),
    );
    await expect(button(page, /11:00 Mira · EJ Cut/)).toHaveCount(Number(mira));
    await expect(button(page, /13:00 Jan · EJ Cut/)).toHaveCount(Number(jan));
  }
  try {
    await calendar(owner, 'owner');
    await calendar(staff, 'staff');
    const mira = await visits(moved);
    const jan = await visits(cancelled);
    await checkDay(owner, true, true);
    await checkDay(staff, true, true);
    await checkVisit(mira, '11:00', day);
    await checkVisit(jan, '13:00', day);

    await button(owner, /11:00 Mira · EJ Cut/).click();
    await button(owner, 'Przenieś').click();
    await button(owner, 'Następny dzień').click();
    await button(owner, '09:00').click();
    await button(owner, 'Tak').click();
    await expect(owner.getByText(/^Wizyta przeniesiona\./)).toBeVisible();
    await button(owner, '‹ Wróć').click();
    await checkDay(owner, false, true);
    await stepCalendarDay(owner, 1);
    await expect(button(owner, /09:00 Mira · EJ Cut/)).toBeVisible();
    await stepCalendarDay(owner, -1);
    await stepCalendarDay(staff, 1);
    await expect(button(staff, /09:00 Mira · EJ Cut/)).toBeVisible();
    await stepCalendarDay(staff, -1);
    await checkDay(staff, false, true);
    await checkVisit(mira, '09:00', next);
    await checkVisit(jan, '13:00', day);
    const change = await waitForEmail(moved, /Twoja wizyta się zmieniła/);
    expect(change.text.split(/\r?\n/).slice(0, 2)).toEqual([
      mailDate(day) + ', 11:00–11:30, EJ Staff, EJ Cut',
      '→ ' + mailDate(next) + ', 09:00–09:30, EJ Staff, EJ Cut',
    ]);
    expect(change.text).toContain(
      encodeURIComponent(new Date(zonedToInstant(next, 540, 'Europe/Warsaw')).toISOString()),
    );

    const reason = 'Choroba specjalisty';
    await button(owner, /13:00 Jan · EJ Cut/).click();
    await button(owner, 'Odwołaj wizytę').click();
    await owner.getByLabel('Powód (klient go zobaczy)').fill(reason);
    await button(owner, 'Odwołaj wizytę').click();
    await button(owner, 'Tak, odwołaj').click();
    await expect(owner.getByText('Odwołana', { exact: true })).toBeVisible();
    await button(owner, '‹ Wróć').click();
    for (const page of [owner, staff]) {
      await stepCalendarDay(page, 1);
      await expect(button(page, /09:00 Mira · EJ Cut/)).toBeVisible();
      await stepCalendarDay(page, -1);
      await checkDay(page, false, false);
    }
    await checkVisit(jan, '13:00', day, true);
    await checkVisit(mira, '09:00', next);
    const cancellation = await waitForEmail(cancelled, /Wizyta odwołana/);
    for (const detail of ['Powód: ' + reason, mailDate(day) + ' 13:00', 'EJ Staff', 'EJ Cut'])
      expect(cancellation.text).toContain(detail);
    expect(cancellation.text).not.toContain('action=confirm');
    async function notices(email: string) {
      return (await listTo(email))
        .map((m) => m.Subject)
        .filter((s) => /Twoja wizyta się zmieniła|Wizyta odwołana/.test(s));
    }
    expect(await notices(moved)).toEqual([change.subject]);
    expect(await notices(cancelled)).toEqual([cancellation.subject]);
    expect(await notices(unaffected)).toEqual([]);
  } finally {
    await Promise.all(pages.map((page) => page.close()));
    business.server.close();
    client.server.close();
  }
});
