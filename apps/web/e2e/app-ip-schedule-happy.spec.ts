import { expect, test, type Locator, type Page } from '@playwright/test';
import type { TimeOff } from '../../mobile-business/src/api';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { openBusinessMenu, openBusinessTeamHours, serveApp } from './mobile-app';
import { hoursRow, pickDay, saveDates, setHours } from './schedule-form';

test.use({
  viewport: { width: 320, height: 740 },
  isMobile: true,
  locale: 'pl-PL',
  timezoneId: 'America/New_York',
});
const base = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
});

async function doubleTap(control: Locator) {
  await control.evaluate((element: HTMLElement) => {
    element.click();
    element.click();
  });
}

async function expectTouchTarget(control: Locator) {
  const box = await control.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

test('checks new leave against the latest absences, including the repeated hour', async ({
  page,
}) => {
  const s = pl.schedule;
  const path = base + '/staff/staff';
  await page.clock.setFixedTime(new Date('2026-10-24T22:15:00Z')); // Sunday in Warsaw.
  await page.route(path + '/working-hours', (route) =>
    route.fulfill({
      json: {
        timezone: 'Europe/Warsaw',
        weekly: [{ weekday: 7, intervals: [{ start: '00:00', end: '06:00' }] }],
        overrides: [],
      },
    }),
  );
  const existing: TimeOff = {
    id: 'second-hour',
    start: '2026-10-25T02:10',
    end: '2026-10-25T02:50',
    note: 'Spotkanie',
    startsAt: '2026-10-25T01:10:00Z',
    endsAt: '2026-10-25T01:50:00Z',
  };
  const saved: TimeOff[] = [];
  let posts = 0;
  await page.route(path + '/time-off', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: saved });
    posts++;
    const body = route.request().postDataJSON();
    expect(body).toEqual({
      start: existing.start,
      end: existing.end,
      note: 'Przerwa',
      checkAppointments: true,
    });
    saved.push({
      ...body,
      id: 'first-hour',
      startsAt: '2026-10-25T00:10:00Z',
      endsAt: '2026-10-25T00:50:00Z',
    });
    return route.abort('connectionreset'); // The POST was committed.
  });
  await page.goto(app.url);
  await openBusinessTeamHours(page);
  await button(page, 'Anna').click();
  const absence = button(page, s.absence);
  await scaleAuditText(page, absence.getByText(s.absence));
  await expectAuditTextFits(absence);
  await expect(page.getByText(s.dayOff, { exact: true })).toHaveCount(6);
  saved.push(existing); // A change since this screen was opened.
  await absence.click();
  await pickDay(page, '2026-10-25');
  await saveDates(page).click();
  const endDate = page.getByRole('group', { name: s.absence, exact: true });
  await expect(endDate).toHaveAccessibleDescription('! ' + pl.touch.overlap);
  await expectAuditTextFits(endDate.getByRole('alert'));
  await page.getByRole('tab', { name: s.partDay, exact: true }).click();
  const part = hoursRow(page, s.offHours);
  await setHours(page, s.offHours, '02:10', '03:00');
  const save = saveDates(page);
  await save.click();
  await expect(part).toHaveAccessibleDescription('! ' + pl.touch.overlap);
  expect(posts).toBe(0);
  await setHours(page, s.offHours, '02:10', '02:50');
  const note = field(page, s.note);
  await note.fill('Przerwa');
  for (const time of await part.getByRole('button').all()) await expectTouchTarget(time);
  await expectTouchTarget(save);
  await doubleTap(save);
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(note).toHaveValue('Przerwa');
  await expect(part).toContainText('02:10–02:50');
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: s.added })).toBeVisible();
  expect(posts).toBe(1);
});

test('corrects midnight and discount errors and retries one promotion at a time', async ({
  page,
}) => {
  const h = pl.happyHours;
  let writes = 0;
  await page.route(base + '/happy-hours', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { rules: [] } });
    writes++;
    const rule = {
      weekdays: [7],
      start: '00:00',
      end: '24:00',
      discountPercent: 90,
      staffIds: [],
      serviceIds: [],
    };
    expect(route.request().postDataJSON()).toEqual({ rules: [rule], expectedRuleIds: [] });
    if (writes === 1) return route.abort('connectionreset');
    return route.fulfill({
      json: { rules: [{ ...rule, id: 'sunday', kind: 'hours', lastMinuteHours: null }] },
    });
  });
  await page.goto(app.url);
  await openBusinessMenu(page, h.open);
  const empty = page.getByRole('status').filter({ hasText: h.empty });
  await scaleAuditText(page, empty);
  await expectAuditTextFits(empty);
  await button(page, h.add).click();
  await button(page, h.scheduled).click();
  const sunday = page
    .getByRole('group', { name: h.days })
    .getByRole('button', { name: 'niedz.', exact: true });
  await sunday.click();
  await expect(sunday).toHaveAttribute('aria-pressed', 'true');
  await expectTouchTarget(sunday);
  const start = field(page, h.start);
  const end = field(page, h.end);
  const percent = field(page, h.percent);
  const save = button(page, h.save);
  await start.fill('24:00');
  await end.fill('24:00');
  await save.click();
  await expect(start).toHaveAccessibleDescription('! ' + h.problem.clock);
  await expect(end).toHaveAttribute('aria-invalid', 'false');
  await start.fill('0:00');
  for (const invalid of ['0', '100', '12,5']) {
    await percent.fill(invalid);
    await save.click();
    await expect(percent).toHaveAccessibleDescription('! ' + h.problem.percent);
    await expectAuditTextFits(page.getByRole('alert'));
  }
  expect(writes).toBe(0);
  await percent.fill('90');
  await doubleTap(save);
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(start).toHaveValue('0:00');
  await expect(end).toHaveValue('24:00');
  await expect(percent).toHaveValue('90');
  await expect(sunday).toHaveAttribute('aria-pressed', 'true');
  expect(writes).toBe(1);
  await save.click();
  await expect(page.getByRole('status')).toHaveText(h.saved);
  await expectAuditTextFits(page.getByText('−90%', { exact: true }));
  expect(writes).toBe(2);
});
