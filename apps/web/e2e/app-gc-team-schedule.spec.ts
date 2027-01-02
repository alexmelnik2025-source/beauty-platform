import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Locator } from '@playwright/test';
import { addDays, dayTitle, weekdayName } from '../../mobile-business/src/day';
import { pl } from '../../mobile-business/src/locales/pl';
import { freshAddress } from './addresses';
import { expectAuditTextFits, scaleAuditText } from './audit-business';
import { waitForEmail } from './mailpit';
import { openBusinessMenu, serveApp } from './mobile-app';
import { addBreak, hoursRow, pickDay, saveDates, setHours } from './schedule-form';
import { openWeek } from './calendar-panel';

async function createSalon(api: APIRequestContext) {
  const account = { email: `gc-${randomUUID()}@example.com`, password: randomUUID() };
  const headers = freshAddress();
  async function post(path: string, data: object) {
    const response = await api.post(path, { headers, data });
    await expect(response).toBeOK();
    return response;
  }
  await post('/v1/auth/register', { ...account, name: 'Owner GC' });
  const mail = await waitForEmail(account.email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  expect(token).toBeTruthy();
  await post('/v1/auth/verify-email', { token: decodeURIComponent(token!) });
  const tokens = await (await post('/v1/auth/login', { ...account, clientType: 'mobile' })).json();
  headers.Authorization = 'Bearer ' + tokens.accessToken;
  const org = await (await post('/v1/organizations', { name: 'Studio GC' })).json();
  const base = `/v1/organizations/${org.id}/locations`;
  const location = await (
    await post(base, {
      name: 'Studio GC',
      city: 'Warszawa',
      addressLine: 'Testowa 1',
      postalCode: '00-001',
    })
  ).json();
  const name = 'Katarzyna Aleksandra Kowalska';
  const staff = await (await post(`${base}/${location.id}/staff`, { displayName: name })).json();
  return {
    token: tokens.refreshToken as string,
    name,
    path: `${base}/${location.id}/staff/${staff.id}`,
    headers,
  };
}

async function doubleTap(control: Locator) {
  await control.evaluate((element: HTMLElement) => {
    element.click();
    element.click();
  });
}

test.use({
  viewport: { width: 320, height: 740 },
  isMobile: true,
  locale: 'pl-PL',
  timezoneId: 'America/New_York',
});
test('a specialist without services can change shifts, retry a lost response and see the updated week', async ({
  request,
  page,
}) => {
  const staff = await createSalon(request);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const tomorrow = addDays(today, 1);
  const weekday = new Date(tomorrow).getUTCDay() || 7;
  await page.clock.setFixedTime(new Date(today + 'T12:00:00Z'));
  await page.addInitScript(
    (token) => localStorage.setItem('beauty.business.refreshToken', token),
    staff.token,
  );
  const app = await serveApp('mobile-business');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const text = (value: string) => page.getByText(value, { exact: true });
  const s = pl.schedule;
  try {
    await page.goto(app.url);
    await openBusinessMenu(page, pl.businessMenu.teamAndHours);
    await scaleAuditText(page, text(staff.name));
    await expectAuditTextFits(text(staff.name));
    await page.getByRole('button', { name: s.teamOpen, exact: true }).click();
    await expectAuditTextFits(button(staff.name).getByText(staff.name));
    await button(staff.name).click();
    await expectAuditTextFits(text(pl.staffProfile.noServices));
    const dayName = weekdayName(weekday, 'pl');
    const day = hoursRow(page, dayName);
    let puts = 0;
    await page.route('**' + staff.path + '/working-hours', (route) => {
      if (route.request().method() === 'PUT' && ++puts === 1)
        return route.abort('internetdisconnected');
      return route.continue();
    });
    await setHours(page, dayName, '18:00', '09:00');
    await button(s.saveWeek).click();
    await expect(day).toHaveAttribute('aria-invalid', 'true');
    expect(puts).toBe(0);
    await setHours(page, dayName, '09:00', '18:00');
    await addBreak(page, '13:00', '14:00');
    await doubleTap(button(s.saveWeek));
    await expect(text(pl.offline.title)).toBeVisible();
    await expect(day).toContainText('09:00–18:00');
    await expect(day).toContainText('13:00–14:00');
    await doubleTap(button(s.saveWeek));
    await expect(text(s.weekSaved)).toBeVisible();
    await expectAuditTextFits(day.getByText(s.break + ' 13:00–14:00', { exact: true }));
    expect(puts).toBe(2);

    await button(s.absence).click();
    await page.getByRole('tab', { name: s.partDay, exact: true }).click();
    const part = hoursRow(page, s.offHours);
    const save = saveDates(page);
    await pickDay(page, today);
    await setHours(page, s.offHours, '11:00', '12:00');
    await save.click();
    await expect(part).toHaveAccessibleDescription('! ' + pl.newVisit.problem.outsideHours);
    await pickDay(page, tomorrow);
    await setHours(page, s.offHours, '12:00', '15:00');
    await save.click();
    await expect(part).toHaveAccessibleDescription('! ' + pl.newVisit.problem.outsideHours);
    let posts = 0;
    await page.route('**' + staff.path + '/time-off', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      posts++;
      const committed = await route.fetch();
      await expect(committed).toBeOK();
      await route.abort('connectionreset');
    });
    await setHours(page, s.offHours, '15:00', '16:00');
    await doubleTap(save);
    await expect(text(pl.offline.title)).toBeVisible();
    await expect(part).toContainText('15:00–16:00');
    await doubleTap(save);
    await expect(text(s.added)).toBeVisible();
    expect(posts).toBe(1);
    const saved = await request.get(staff.path + '/time-off', { headers: staff.headers });
    await expect(saved).toBeOK();
    expect(await saved.json()).toEqual([
      expect.objectContaining({ start: tomorrow + 'T15:00', end: tomorrow + 'T16:00' }),
    ]);

    await button(s.back).click();
    await button(s.back).click();
    await button(pl.team.back).click();
    await page.getByRole('tab', { name: pl.navigation.calendar, exact: true }).click();
    await openWeek(page);
    await button('Obłożenie').click();
    if (weekday === 1) await button(pl.week.next).click();
    const row = page.getByRole('button', { name: new RegExp(dayTitle(tomorrow, 'pl')) });
    await expect(row).toHaveAccessibleName(/pracują: 1/);
  } finally {
    app.server.close();
  }
});
