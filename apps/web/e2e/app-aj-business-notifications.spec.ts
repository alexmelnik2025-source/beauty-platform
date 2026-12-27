import { todayIn } from '../../mobile-business/src/day';
import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
// The plan of a day is news on that day only.
const date = todayIn();
const service = 'KonsultacjaIndywidualnaZPielęgnacjąIModelowaniemWłosów';
const summary = {
  id: 'summary',
  organizationId: 'org',
  type: 'summary.morning',
  read: true,
  data: { locationId: 'loc', date, products: [service], summary: { visits: 1 } },
};
const failure = { status: 500, json: { error: { message: 'Internal error' } } };

for (const [locale, width] of [
  ['uk', 320],
  ['en', 390],
] as const) {
  test.describe(`salon notifications ${locale} ${width}px`, () => {
    test.use({ locale, viewport: { width, height: 740 }, isMobile: true });
    test('retries inbox and day, announces empty states and fits 130% text', async ({ page }) => {
      const t = DICTIONARIES[locale];
      const n = t.notifications;
      await installAuditSession(page, 'staff');
      let reads = 0;
      await page.route('**/v1/me/notifications?*', (route) => {
        reads++;
        return route.fulfill(reads === 1 ? failure : { json: reads === 2 ? [] : [summary] });
      });
      await page.goto(preview());
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await page.getByRole('button', { name: n.open, exact: true }).click();
      const list = page.getByRole('list', { name: n.title });
      await enlargeText(list.getByRole('heading', { name: n.title }), width);
      await expect(list.getByRole('alert')).toHaveText(n.loadError);
      await expectAuditTextFits(list.getByRole('alert'));
      const retry = page.getByRole('button', { name: t.retry, exact: true });
      await retry.click();
      await expect(list.getByRole('status')).toHaveText(n.empty);
      await expect(list.getByRole('button')).toHaveCount(1);
      await list.getByRole('button', { name: n.back, exact: true }).click();
      await page.getByRole('button', { name: n.open, exact: true }).click();
      const row = list.getByRole('button', { name: new RegExp(n.alerts.morning) });
      await expect(row).toHaveAccessibleName(new RegExp(service));
      await expectAuditTextFits(row);
      const calendar = '**' + auditBase + '/calendar?from=' + date + '&to=' + date;
      await page.route(calendar, (route) => route.fulfill(failure), { times: 1 });
      await row.click();
      await expect(page.getByRole('alert')).toHaveText(n.dayLoadError);
      await expectAuditTextFits(page.getByRole('alert'));
      await retry.click();
      await expect(page.getByRole('status')).toHaveText(t.day.empty);
      await expectAuditTextFits(page.getByRole('status'));
      await page.getByRole('button', { name: n.back, exact: true }).click();
      await page.route(calendar, (route) =>
        route.fulfill({
          json: {
            location: { timezone: 'Europe/Warsaw' },
            appointments: [
              {
                id: 'visit',
                date,
                time: '09:00',
                start: date + 'T08:00:00Z',
                end: date + 'T09:00:00Z',
                status: 'confirmed',
                service: { name: service },
                staff: { displayName: 'Anna' },
                customer: { name: 'Eva', birthdayToday: true },
                awaitingApproval: true,
              },
            ],
          },
        }),
      );
      await row.click();
      const visit = page.getByRole('button', {
        name: [
          '09:00',
          'Eva',
          service,
          'Anna',
          t.visit.awaitingApproval,
          t.visit.birthdayToday,
        ].join(', '),
        exact: true,
      });
      await expectAuditTextFits(visit);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });
  });
}
