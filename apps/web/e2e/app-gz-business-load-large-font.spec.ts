import { expect, test, type Locator } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { addDays } from '../../mobile-business/src/day';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openBusinessTeamHours } from './mobile-app';
import { hoursRow, pickLastDay, saveDates, setHours } from './schedule-form';
import { openWeek } from './calendar-panel';

const url = useAuditPreview();
test.use({
  viewport: { width: 320, height: 740 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
});
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date('2026-12-16T12:00:00Z'));
});
async function tap(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(control);
  await control.tap();
}
test('load at 200% keeps dates, hours and percentages inside the screen', async ({ page }) => {
  await page.route('**' + auditBase + '/calendar?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const from = params.get('from')!,
      to = params.get('to')!;
    const days = [];
    for (let date = from; date <= to; date = addDays(date, 1))
      days.push({ date, intervals: [{ start: '10:00', end: '11:00' }] });
    return route.fulfill({
      json: {
        from,
        to,
        staff: [{ id: 'staff', displayName: 'Anna', days }],
        appointments: [],
        blocks: [],
        timeOff: [],
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
      },
    });
  });
  await page.goto(url());
  await openWeek(page);
  await page.getByRole('button', { name: 'Obłożenie', exact: true }).click();
  const map = page.getByTestId('load-map');
  const hour = page.getByTestId('load-2026-12-20-10');
  await expect(hour).toBeVisible();
  const size = () =>
    map
      .getByText('16', { exact: true })
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  await expect(map.getByText('10', { exact: true })).toHaveCount(3);
  await expectAuditTextFits(map);
  await tap(page.getByRole('button', { name: pl.week.month, exact: true }));
  const day = page.getByTestId('load-day-2026-12-31');
  await expect(day).toBeVisible();
  await expectAuditTextFits(map);
  await tap(day);
  await expect(page.getByTestId('calendar-header')).toBeVisible();
});
test('schedule at 200% keeps editing actions accessible', async ({ page }) => {
  const base = '**' + auditBase + '/staff/staff/';
  await page.route(base + 'working-hours', (r) =>
    r.fulfill({ json: { timezone: 'Europe/Warsaw', weekly: [], overrides: [] } }),
  );
  await page.route(base + 'time-off', (r) => r.fulfill({ json: [] }));
  await page.goto(url());
  await openBusinessTeamHours(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Anna').click();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  const s = pl.schedule;
  await setHours(page, 'wtorek', '09:00', '17:00');
  await expectAuditTextFits(button(s.saveWeek));
  // The day off again: nothing is left to save.
  await hoursRow(page, 'wtorek').getByRole('switch').click();
  await expect(button(s.saveWeek)).toHaveCount(0);
  await tap(button(s.absence));
  await tap(page.getByRole('tab', { name: s.otherHours, exact: true }));
  await expectAuditTextFits(button(s.specialSave));
  await pickLastDay(page);
  await expectAuditTextFits(saveDates(page));
});
