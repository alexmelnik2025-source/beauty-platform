import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { openBusinessTeamHours, serveApp } from './mobile-app';
import { expectHours, hoursRow, setHours } from './schedule-form';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const base = '**' + auditBase;
const s = pl.schedule;
const date = '2027-01-04';

for (const width of [320, 1280]) {
  test.describe(String(width), () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true });
    test('moves a whole-day block from a shift ending at midnight', async ({ page }) => {
      await installAuditSession(page, 'manager');
      await page.clock.setFixedTime(new Date(date + 'T09:00:00Z'));
      await page.route(base + '/calendar?*', (r) =>
        r.fulfill({
          json: {
            from: date,
            to: date,
            location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
            staff: [
              {
                id: 'staff',
                displayName: 'Anna',
                days: [{ date, intervals: [{ start: '23:00', end: '24:00' }] }],
              },
            ],
            timeOff: [],
            appointments: [],
            blocks: [],
          },
        }),
      );
      await page.route(base + '/time-blocks', (r) =>
        r.request().method() === 'POST'
          ? r.fulfill({ status: 201, json: { id: 'day' } })
          : r.fallback(),
      );
      await page.goto(app.url);
      await page.getByTestId('free-23:00').click({ position: { x: 10, y: 2 } });
      await button(page, pl.blocks.add).click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await button(page, pl.touch.wholeDay).click();
      const later = button(page, pl.touch.start + ' · ' + s.later);
      const box = await later.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.width).toBeGreaterThanOrEqual(44);
      await later.click();
      const [post] = await Promise.all([
        page.waitForRequest((r) => r.url().endsWith('/time-blocks') && r.method() === 'POST'),
        button(page, pl.blocks.save).click(),
      ]);
      expect(post.postDataJSON()).toEqual({
        staffId: 'staff',
        start: '2027-01-05T00:00:00+01:00',
        end: '2027-01-06T00:00:00+01:00',
        reason: '',
      });
      await expect(page.getByText(pl.touch.saved, { exact: true })).toBeVisible();
    });

    test('team schedule grant moves a shift to Tuesday and retries the same hours', async ({
      page,
    }) => {
      await installAuditSession(page, 'staff', { manageTeam: true });
      const path = base + '/staff/staff';
      const hours = {
        timezone: 'Europe/Warsaw',
        weekly: [{ weekday: 1, intervals: [{ start: '09:00', end: '18:00' }] }],
        overrides: [],
      };
      const requests: unknown[] = [];
      await page.route(path + '/working-hours', (r) => {
        if (r.request().method() === 'GET') return r.fulfill({ json: hours });
        const body = r.request().postDataJSON();
        requests.push(body);
        return requests.length === 1
          ? r.abort('connectionreset')
          : r.fulfill({ json: { ...hours, weekly: body.days } });
      });
      await page.route(path + '/time-off', (r) => r.fulfill({ json: [] }));
      await page.goto(app.url);
      await openBusinessTeamHours(page);
      await button(page, 'Anna').click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await expectAuditTextFits(button(page, s.absence));
      const monday = hoursRow(page, 'poniedziałek').getByRole('switch');
      const tuesday = hoursRow(page, 'wtorek');
      await monday.click();
      await setHours(page, 'wtorek', '20:00', '06:00');
      await button(page, s.saveWeek).click();
      await expect(tuesday).toHaveAttribute('aria-invalid', 'true');
      await setHours(page, 'wtorek', '06:00', '20:00');
      await button(page, s.saveWeek).click();
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        pl.offline.title,
      );
      await expectHours(page, 'wtorek', '06:00', '20:00');
      await expect(monday).not.toBeChecked();
      await button(page, s.saveWeek).click();
      await expect(page.getByText(s.weekSaved, { exact: true })).toBeVisible();
      const body = { days: [{ weekday: 2, intervals: [{ start: '06:00', end: '20:00' }] }] };
      expect(requests).toEqual([body, body]);
      await expect(page.getByText(s.dayOff, { exact: true })).toHaveCount(6);
    });
  });
}

test('manager corrects an overnight block after an invalid end and a conflicting visit', async ({
  page,
}) => {
  await installAuditSession(page, 'manager');
  await page.clock.setFixedTime(new Date(date + 'T09:00:00Z'));
  await page.route(base + '/calendar?*', (r) =>
    r.fulfill({
      json: {
        from: date,
        to: date,
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
        staff: [
          {
            id: 'staff',
            displayName: 'Anna',
            days: [{ date, intervals: [{ start: '22:00', end: '24:00' }] }],
          },
        ],
        timeOff: [],
        appointments: [],
        blocks: [],
      },
    }),
  );
  const bodies: unknown[] = [];
  await page.route(base + '/time-blocks', (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    bodies.push(r.request().postDataJSON());
    return bodies.length === 1
      ? r.fulfill({ status: 409, json: { error: { code: 'APPOINTMENTS_IN_THE_WAY' } } })
      : r.fulfill({ status: 201, json: { id: 'saved' } });
  });
  await page.goto(app.url);
  await page.getByTestId('free-22:00').click({ position: { x: 10, y: 2 } });
  await button(page, pl.blocks.add).click();
  await button(page, pl.blocks.wholeSalon).click();
  await button(page, pl.touch.end + ' · ' + s.earlier).click();
  const end = page.getByRole('group', { name: pl.touch.end, exact: true });
  await button(page, pl.blocks.save).click();
  await expect(end).toHaveAccessibleDescription('! ' + pl.blocks.badRange);
  expect(bodies).toHaveLength(0);
  const later = button(page, pl.touch.end + ' · ' + s.later);
  await later.click();
  await button(page, pl.blocks.save).click();
  await expect(page.getByText(pl.blocks.visitsTextUnknown, { exact: true })).toBeVisible();
  await button(page, pl.blocks.goBack).click();
  await expect(page.getByText(pl.blocks.visitsTitle, { exact: true })).toHaveCount(0);
  // Change to Anna's own overnight block instead of blocking the entire salon.
  await button(page, 'Anna').click();
  await later.click();
  await button(page, pl.blocks.save).click();
  await expect(page.getByText(pl.touch.saved, { exact: true })).toBeVisible();
  expect(bodies).toEqual([
    { staffId: null, start: date + 'T22:00:00+01:00', end: date + 'T23:00:00+01:00', reason: '' },
    {
      staffId: 'staff',
      start: date + 'T22:00:00+01:00',
      end: '2027-01-05T23:00:00+01:00',
      reason: '',
    },
  ]);
});
