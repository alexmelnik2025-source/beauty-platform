import { expect, test } from '@playwright/test';
import type { MemberList } from '../../mobile-business/src/api';
import { addDays } from '../../mobile-business/src/day';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { stepCalendarDay } from './calendar-day-navigation';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl' });

test('specialist signs in, chooses a calendar and follows the owner’s permission changes', async ({
  playwright,
  page,
}) => {
  const api = await playwright.request.newContext({
    baseURL: process.env.API_URL ?? 'http://localhost:4000',
    extraHTTPHeaders: freshAddress(),
  });
  const app = await serveApp('mobile-business');
  try {
    const salon = await createRoleSalon(api);
    const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
    const members = salon.base + '/members';
    const team = await api.get(members, { headers });
    await expect(team).toBeOK();
    const roster: MemberList = await team.json();
    const staff = roster.find((member) => member.role === 'staff')!;
    const date = addDays(salon.today, 1);
    const calendar = salon.base + '/locations/' + staff.locationIds[0] + '/calendar';
    const manager = await salon.login('manager');
    const t = DICTIONARIES.pl;
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
    const own = button(/EJ Own Client · EJ Cut( · .+)?$/);
    const other = button(/EJ Other Client · EJ Cut( · .+)?$/);
    const scope = page.getByTestId('calendar-scope');
    await seedBusinessLocale(page);
    await page.clock.setFixedTime(new Date(salon.today + 'T12:00:00Z'));
    async function openCalendarDay() {
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      await stepCalendarDay(page, 1);
      await expect(own).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    }
    await page.goto(app.url);
    await page.getByRole('textbox', { name: t.signIn.contact }).fill(staff.user.email);
    await button(t.signIn.sendCode).click();
    const mail = await waitForEmail(staff.user.email, /Kod logowania do aplikacji salonu/);
    await page
      .getByRole('textbox', { name: t.signIn.code, exact: true })
      .fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
    await button(t.signIn.confirm).click();
    await openCalendarDay();
    await expect(other).toBeVisible();
    await scope.click();
    await page.getByRole('radio', { name: t.navigation.myCalendar }).click();
    await expect(other).toHaveCount(0);
    await expect(own).toBeVisible();
    await scope.click();
    await page.getByRole('radio', { name: t.navigation.allStaff }).click();
    await expect(other).toBeVisible();

    let version = staff.version;
    for (const overrides of [
      { viewAllAppointments: false, createOwnAppointments: true },
      { viewAllAppointments: true, createOwnAppointments: false },
      { viewAllAppointments: true, createOwnAppointments: true },
    ]) {
      const updated = await api.put(members + '/' + staff.membershipId + '/permissions', {
        headers,
        data: { version, staffCategoryId: null, overrides },
      });
      await expect(updated).toBeOK();
      version = (await updated.json()).version;
      await page.reload();
      await openCalendarDay();
      await expect(scope).toHaveCount(Number(overrides.viewAllAppointments));
      await expect(other).toHaveCount(Number(overrides.viewAllAppointments));
      await button(t.day.actions).click();
      await expect(button(t.newVisit.title)).toHaveCount(Number(overrides.createOwnAppointments));
      await button(t.day.actions).click();
      if (!overrides.viewAllAppointments) {
        for (const token of [salon.ownerAccessToken, manager.accessToken]) {
          const response = await api.get(calendar, {
            headers: { Authorization: 'Bearer ' + token },
            params: { from: date, to: date },
          });
          await expect(response).toBeOK();
          expect((await response.json()).appointments).toHaveLength(2);
        }
      }
    }
  } finally {
    app.server.close();
    await api.dispose();
  }
});
