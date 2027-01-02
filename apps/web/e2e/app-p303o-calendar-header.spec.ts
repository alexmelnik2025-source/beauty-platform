import { expect, test } from '@playwright/test';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';
import { openMonth, openWeek } from './calendar-panel';

test.use({ locale: 'pl', isMobile: true, hasTouch: true, viewport: { width: 320, height: 820 } });

test('calendar hours and seven day targets at 320 px with double text', async ({ page }) => {
  const date = '2026-12-12';
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date(date + 'T09:00:00Z'));
  await page.route('**' + auditBase + '/calendar?**', (route) =>
    route.fulfill({
      json: {
        from: date,
        to: date,
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
        staff: [
          {
            id: 'a',
            displayName: 'Anna',
            days: [{ date, intervals: [{ start: '09:00', end: '14:00' }] }],
          },
        ],
        appointments: [],
        blocks: [],
        timeOff: [],
      },
    }),
  );
  const app = await serveApp('mobile-business');
  try {
    await page.goto(app.url);
    const header = page.getByTestId('calendar-header');
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await openWeek(page);
    await expect(header.getByTestId('calendar-hours')).toHaveText('09:00–14:00');
    const week = page.getByTestId('week-' + date);
    await expect(week.getByText('niedz.', { exact: true })).toHaveCSS('font-size', '24px');
    await expectAuditTextFits(week);
    const days = week.getByRole('button');
    await expect(days).toHaveCount(7);
    for (const day of await days.all()) {
      const box = (await day.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
    }
    await openMonth(page);
    await expectAuditTextFits(page.getByTestId('calendar-month'));
  } finally {
    app.server.close();
  }
});
