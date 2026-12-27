import { todayIn } from '../../mobile-business/src/day';
import { expect, test } from '@playwright/test';
import { pl as t } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();

test('rechecks an empty inbox once and reuses a populated day until refresh', async ({ page }) => {
  await installAuditSession(page, 'staff');
  const date = todayIn(); // The plan of a day is news on that day only.
  const n = t.notifications;
  let inbox = 0,
    days = 0;
  await page.route('**/v1/me/notifications?*', (route) =>
    route.fulfill({
      json:
        ++inbox === 1
          ? []
          : [
              {
                id: 'summary',
                organizationId: 'org',
                type: 'summary.morning',
                read: true,
                data: { locationId: 'loc', date, summary: { visits: 1 } },
              },
            ],
    }),
  );
  await page.route('**' + auditBase + '/calendar?from=' + date + '&to=' + date, (route) =>
    route.fulfill({
      json: {
        location: { timezone: 'UTC' },
        appointments: [
          {
            id: 'one',
            date,
            time: '10:00',
            start: date + 'T10:00Z',
            end: date + 'T11:00Z',
            service: { name: 'Cut' },
            customer: { name: 'Eva ' + ++days },
          },
        ],
      },
    }),
  );
  await page.goto(preview());
  const back = page.getByRole('button', { name: n.back, exact: true });
  await openBusinessMenu(page, n.open);
  await expect(page.getByRole('status')).toHaveText(n.empty);
  await back.click();
  await openBusinessMenu(page, n.open);
  const summary = page.getByRole('button', { name: new RegExp(n.alerts.morning) });
  await expect(summary).toBeVisible();
  // The calendar behind the inbox reads today as well: count only what the inbox reads from here.
  await page.waitForLoadState('networkidle');
  days = 0;
  for (let i = 0; i < 2; i++) {
    await summary.click();
    await expect(page.getByRole('button', { name: /Eva 1/ })).toBeVisible();
    await back.click();
  }
  expect(inbox).toBe(2);
  expect(days).toBe(1);
  await page.getByRole('button', { name: t.day.refresh, exact: true }).click();
  await expect.poll(() => inbox).toBe(3);
  await summary.click();
  await expect(page.getByRole('button', { name: /Eva 2/ })).toBeVisible();
  expect(days).toBe(2);
});

test('a one-item inbox check keeps earlier arrivals accessible for this salon', async ({
  page,
}) => {
  await installAuditSession(page, 'staff');
  const notice = (id: string, locationId = 'loc') => ({
    id,
    organizationId: 'org',
    type: 'summary.morning',
    read: true,
    data: { locationId, date: todayIn(), summary: { visits: 1 } },
  });
  const queries: string[] = [];
  await page.route('**/v1/me/notifications?*', (route) => {
    const { search } = new URL(route.request().url());
    queries.push(search);
    const pages = [[], [notice('latest')], [notice('other', 'elsewhere'), notice('earlier')]];
    return route.fulfill({ json: pages[queries.length - 1] ?? [] });
  });
  await page.goto(preview());
  const n = t.notifications;
  await openBusinessMenu(page, n.open);
  await expect(page.getByRole('status')).toHaveText(n.empty);
  await page.getByRole('button', { name: n.back, exact: true }).click();
  await openBusinessMenu(page, n.open);
  const summaries = page.getByRole('button', { name: new RegExp(n.alerts.morning) });
  await expect(summaries).toHaveCount(1);
  const more = page.getByRole('button', { name: t.history.more, exact: true });
  await more.click();
  await expect(summaries).toHaveCount(2);
  await expect(more).toHaveCount(0);
  expect(queries).toEqual(['?limit=100', '?limit=1', '?limit=100&before=latest']);
});
