import { expect, test, type Page } from '@playwright/test';
import type { TimeOff } from '../../mobile-business/src/api';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';
import { hoursRow, pickDay, saveDates, setHours } from './schedule-form';
import { openWeek } from './calendar-panel';

test.use({
  viewport: { width: 320, height: 740 },
  isMobile: true,
  locale: 'pl-PL',
  timezoneId: 'America/New_York',
});

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const staffPath = '**' + auditBase + '/staff/staff';
const s = pl.schedule;

async function openApp(page: Page, role: 'owner' | 'staff') {
  await installAuditSession(page, role);
  await page.route(staffPath + '/working-hours', (route) =>
    route.fulfill({
      json: { timezone: 'Europe/Warsaw', weekly: [], overrides: [] },
    }),
  );
  // Sunday in Warsaw, still Saturday on the phone.
  await page.clock.setFixedTime(new Date('2026-03-29T00:30:00Z'));
  await page.goto(app.url);
}

test('the owner can validate special hours and retry leave after a lost response', async ({
  page,
}) => {
  const saved: TimeOff[] = [];
  let posts = 0;
  let reads = 0;
  await openApp(page, 'owner');
  await page.route('**/v1/organizations/org/members', (route) => route.fulfill({ json: [] }));
  await page.route('**/v1/organizations/org/invitations', (route) => route.fulfill({ json: [] }));
  await page.route(staffPath + '/time-off', async (route) => {
    if (route.request().method() === 'GET') {
      reads++;
      return route.fulfill({ json: saved });
    }
    expect(route.request().method()).toBe('POST');
    posts++;
    const body = route.request().postDataJSON();
    expect(body).toEqual({
      start: '2026-03-29T00:00',
      end: '2026-03-31T00:00',
      note: 'Urlop',
      checkAppointments: true,
    });
    saved.push({
      ...body,
      id: 'leave',
      startsAt: '2026-03-28T23:00:00Z',
      endsAt: '2026-03-30T22:00:00Z',
    });
    return route.abort('connectionreset');
  });

  await openBusinessMenu(page, pl.businessMenu.teamAndHours);
  const name = page.getByText('Anna', { exact: true });
  await scaleAuditText(page, name);
  await button(page, 'Anna').click();
  await button(page, pl.team.access).click();
  await expectAuditTextFits(button(page, pl.team.invite + ': Anna'));
  await button(page, '‹ ' + pl.team.title).click();
  await page.getByRole('button', { name: s.teamOpen, exact: true }).click();
  await expectAuditTextFits(button(page, 'Anna'));
  await button(page, 'Anna').click();
  await expect(page.getByText(s.dayOff, { exact: true })).toHaveCount(7);

  await button(page, s.absence).click();
  await page.getByRole('tab', { name: s.otherHours, exact: true }).click();
  await pickDay(page, '2026-03-29');
  const hours = hoursRow(page, s.specialHours);
  await setHours(page, s.specialHours, '02:30', '04:00');
  await saveDates(page).click();
  await expect(hours).toHaveAttribute('aria-invalid', 'true');
  await expect(hours).toHaveAccessibleDescription('! ' + s.specialBad);
  await expectAuditTextFits(page.getByRole('alert'));
  await button(page, s.back).click();

  await button(page, s.absence).click();
  await pickDay(page, '2026-03-29');
  await pickDay(page, '2026-03-30');
  const note = page.getByRole('textbox', { name: s.note });
  await note.fill(' Urlop ');
  const save = saveDates(page);
  await expectAuditTextFits(save);
  await save.evaluate((node: HTMLElement) => {
    node.click();
    node.click();
  });
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(note).toHaveValue(' Urlop ');
  expect(reads).toBe(2); // Initial load and one check for an existing absence.
  expect(posts).toBe(1);

  await save.click();
  await expect(page.getByRole('status').filter({ hasText: s.added })).toBeVisible();
  await expectAuditTextFits(page.getByText('Urlop', { exact: true }));
  expect(reads).toBe(3);
  expect(posts).toBe(1);
});

test('a specialist sees seven days off in their own schedule and the empty salon week', async ({
  page,
}) => {
  await openApp(page, 'staff');
  await page.route(staffPath + '/time-off', (route) => route.fulfill({ json: [] }));
  await openBusinessMenu(page, s.open);
  const readOnly = page.getByText(s.readOnly, { exact: true });
  await scaleAuditText(page, readOnly);
  await expectAuditTextFits(readOnly);
  await expect(page.getByText(s.dayOff, { exact: true })).toHaveCount(7);
  await expect(button(page, s.saveWeek)).toHaveCount(0);
  await button(page, s.back).click();
  await page.getByRole('tab', { name: pl.navigation.calendar, exact: true }).click();
  await openWeek(page);
  await button(page, 'Obłożenie').click();
  const free = pl.week.free + ' · ' + pl.week.closed;
  await expect(page.getByRole('button', { name: new RegExp(free) })).toHaveCount(7);
  const sunday = button(page, 'niedziela, 29 marca · ' + pl.week.today + ': ' + free);
  await expectAuditTextFits(sunday);
  await sunday.click();
  await openWeek(page);
  await expect(button(page, 'Obłożenie')).toBeVisible();
});
