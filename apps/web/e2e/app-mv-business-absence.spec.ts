import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

test('keeps the calendar absence draft through overlap and a lost POST response', async ({
  page,
}) => {
  await installAuditSession(page, 'manager');
  const date = '2027-01-04';
  await page.clock.setFixedTime(new Date(date + 'T09:00:00Z'));
  await page.route('**' + auditBase + '/calendar?*', (route) =>
    route.fulfill({
      json: {
        from: date,
        to: date,
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
        staff: [
          {
            id: 'staff',
            displayName: 'Anna',
            days: [{ date, intervals: [{ start: '12:00', end: '14:00' }] }],
          },
        ],
        timeOff: [],
        appointments: [],
        blocks: [],
      },
    }),
  );
  const off = {
    id: 'off',
    start: date + 'T12:15',
    end: date + 'T12:45',
    startsAt: date + 'T11:15Z',
    endsAt: date + 'T11:45Z',
    note: '',
  };
  let existing = [off];
  let posts = 0;
  await page.route('**' + auditBase + '/staff/staff/time-off', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: existing });
    posts++;
    const body = route.request().postDataJSON();
    expect(body).toEqual({
      start: date + 'T12:00',
      end: date + 'T13:00',
      note: 'Urlop',
      checkAppointments: true,
    });
    existing = [{ ...body, id: 'saved', startsAt: date + 'T11:00Z', endsAt: date + 'T12:00Z' }];
    return route.abort('connectionreset');
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto(app.url);
  await page.getByTestId('free-12:00').click({ position: { x: 10, y: 2 } });
  await button(pl.touch.absence).click();
  const reason = page.getByRole('textbox', { name: pl.touch.optionalReason });
  await reason.fill('Urlop');
  const save = button(pl.schedule.save);
  await save.click();
  await expect(
    page.getByRole('group', { name: pl.touch.end, exact: true }),
  ).toHaveAccessibleDescription('! ' + pl.touch.overlap);
  expect(posts).toBe(0);
  existing = [];
  await save.click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(reason).toHaveValue('Urlop');
  await save.click();
  await expect(page.getByText(pl.touch.saved, { exact: true })).toBeVisible();
  expect(posts).toBe(1);
});
