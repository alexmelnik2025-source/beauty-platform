import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

test('keeps the draft of a whole blocked day through a lost POST response', async ({ page }) => {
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
  let existing: object[] = [];
  const posts: object[] = [];
  await page.route('**' + auditBase + '/time-blocks?*', (route) =>
    route.fulfill({ json: existing }),
  );
  await page.route('**' + auditBase + '/time-blocks', (route) => {
    const body = route.request().postDataJSON();
    posts.push(body);
    existing = [{ ...body, id: 'saved', date, time: '00:00', version: 1, deleted: false }];
    return route.abort('connectionreset');
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto(app.url);
  await page.getByTestId('free-12:00').click({ position: { x: 10, y: 2 } });
  await button(pl.blocks.add).click();
  await button(pl.touch.wholeDay).click();
  const reason = page.getByRole('textbox', { name: pl.touch.optionalReason });
  await reason.fill('Urlop');
  const save = button(pl.blocks.save);
  await save.click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(reason).toHaveValue('Urlop');
  await save.click();
  await expect(page.getByText(pl.touch.saved, { exact: true })).toBeVisible();
  expect(posts).toEqual([
    {
      staffId: 'staff',
      start: date + 'T00:00:00+01:00',
      end: '2027-01-05T00:00:00+01:00',
      reason: 'Urlop',
    },
  ]);
});
