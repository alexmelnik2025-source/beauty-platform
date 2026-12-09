import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Locator } from '@playwright/test';
import { addDays, dayTitle, weekdayName } from '../../mobile-business/src/day';
import { pl } from '../../mobile-business/src/locales/pl';
import { freshAddress } from './addresses';
import { expectAuditTextFits, scaleAuditText } from './audit-business';
import { waitForEmail } from './mailpit';
import { openBusinessMenu, serveApp } from './mobile-app';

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
    await button(s.editWeek).click();
    const day = page.getByLabel(weekdayName(weekday, 'pl'), { exact: true });
    let puts = 0;
    await page.route('**' + staff.path + '/working-hours', (route) => {
      if (route.request().method() === 'PUT' && ++puts === 1)
        return route.abort('internetdisconnected');
      return route.continue();
    });
    await day.fill('9–13, 12–18');
    await button(s.saveWeek).click();
    await expect(day).toHaveAttribute('aria-invalid', 'true');
    expect(puts).toBe(0);
    await day.fill('9–13, 14–18');
    await doubleTap(button(s.saveWeek));
    await expect(text(pl.offline.title)).toBeVisible();
    await expect(day).toHaveValue('9–13, 14–18');
    await doubleTap(button(s.saveWeek));
    await expectAuditTextFits(text('09:00–13:00, 14:00–18:00'));
    expect(puts).toBe(2);

    await button(s.add).click();
    await button(s.partDay).click();
    const part = page.getByLabel(s.offHours, { exact: true });
    await part.fill('11–12');
    await button(s.save).click();
    await expect(part).toHaveAccessibleDescription('! ' + pl.newVisit.problem.outsideHours);
    await button(s.specialDay + ': ' + s.later).click();
    await part.fill('12–15');
    await button(s.save).click();
    await expect(part).toHaveAccessibleDescription('! ' + pl.newVisit.problem.outsideHours);
    let posts = 0;
    await page.route('**' + staff.path + '/time-off', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      posts++;
      const committed = await route.fetch();
      await expect(committed).toBeOK();
      await route.abort('connectionreset');
    });
    await part.fill('15–16');
    await doubleTap(button(s.save));
    await expect(text(pl.offline.title)).toBeVisible();
    await expect(part).toHaveValue('15–16');
    await doubleTap(button(s.save));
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
    await button(pl.week.open).click();
    if (weekday === 1) await button(pl.week.next).click();
    const row = page.getByRole('button', { name: new RegExp(dayTitle(tomorrow, 'pl')) });
    await expect(row).toHaveAccessibleName(/pracują: 1/);
  } finally {
    app.server.close();
  }
});
