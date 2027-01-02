import { expect, test, type Locator, type Page } from '@playwright/test';
import { dayTitle } from '../../mobile-business/src/day';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { refreshCalendarDay } from './calendar-day-navigation';
import { enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openWeek } from './calendar-panel';

const preview = useAuditPreview();
const date = '2026-12-16';
const customer = 'Aleksandra Katarzyna Kowalska-Wiśniewska Nowakowska';

async function calendar(page: Page, role: 'owner' | 'staff') {
  await installAuditSession(page, role, { blockOwnTime: true });
  await page.clock.setFixedTime(new Date(date + 'T09:00:00Z'));
  const staff = {
    id: 'staff',
    displayName: 'Anna',
    days: [{ date, intervals: [{ start: '09:00', end: '16:00' }] }],
  };
  const appointments = ['11', '15'].map((hour) => ({
    id: hour,
    staff,
    date,
    time: hour + ':00',
    start: date + 'T' + hour + ':00:00+01:00',
    end: date + 'T' + hour + ':55:00+01:00',
    status: 'confirmed',
    service: { name: 'Cut' },
    customer: { name: hour === '15' ? customer : 'Anna' },
  }));
  await page.route('**' + auditBase + '/calendar?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const from = params.get('from')!;
    const to = params.get('to')!;
    return route.fulfill({
      json: {
        from,
        to,
        staff: [staff],
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
        appointments: from <= date && date <= to ? appointments : [],
        blocks: [],
        timeOff: [],
      },
    });
  });
  await page.route('**' + auditBase + '/waitlist?*', (route) =>
    route.fulfill({ json: { from: date, items: [] } }),
  );
  await page.goto(preview());
}

async function reveal(control: Locator) {
  await control.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect(control).toBeInViewport({ ratio: 1 });
  return (await control.boundingBox())!;
}

async function checkVisit(page: Page) {
  const block = page.getByTestId('calendar-visit-15');
  const box = await reveal(block);
  const name = block.getByText(customer, { exact: true });
  await expect(name).toHaveCSS('text-overflow', 'ellipsis');
  await expect(name).toHaveCSS('overflow', 'hidden');
  expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  const line = (await name.boundingBox())!;
  expect(line.x).toBeGreaterThanOrEqual(box.x);
  expect(line.x + line.width).toBeLessThanOrEqual(box.x + box.width);
  expect(line.y + line.height).toBeLessThanOrEqual(box.y + box.height);
  return box;
}

for (const locale of ['pl', 'ru'] as const) {
  const t = DICTIONARIES[locale];
  for (const width of [320, 390]) {
    test.describe(locale + ' ' + width + 'px / 130%', () => {
      test.use({ locale, viewport: { width, height: 740 }, isMobile: true });
      for (const role of ['owner', 'staff'] as const) {
        test(role + ' day, week and block validation', async ({ page }) => {
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          await calendar(page, role);
          const header = page.getByTestId('calendar-header');
          await enlargeText(header.getByTestId('calendar-date').getByText(/⌄/), width);
          await expectAuditTextFits(header);
          const dateButton = page.getByTestId('calendar-date');
          expect((await reveal(dateButton)).height).toBeGreaterThanOrEqual(44);
          await openWeek(page);
          await page.getByTestId('day-2026-12-17').click();
          await expect(dateButton).toContainText('17');
          await expectAuditTextFits(header);
          await page.getByTestId('day-' + date).click();
          await expectAuditTextFits(page.getByTestId('week-' + date));

          await expect(
            page.getByRole('tab', { name: t.navigation.calendar, exact: true }),
          ).toBeVisible();
          const bar = page.getByRole('tablist');
          const plus = button(t.day.actions);
          const gridVisit = await checkVisit(page);
          expect(gridVisit.y + gridVisit.height).toBeLessThanOrEqual((await plus.boundingBox())!.y);
          async function checkControl(tile: Locator, bottom: Locator | null = bar) {
            const box = await reveal(tile);
            expect(box.height).toBeGreaterThanOrEqual(44);
            expect(box.width).toBeGreaterThanOrEqual(44);
            await expectAuditTextFits(tile);
            expect(box.y + box.height).toBeLessThanOrEqual(
              bottom ? (await bottom.boundingBox())!.y : page.viewportSize()!.height,
            );
          }
          for (const tile of [
            button(t.notifications.open),
            button(t.week.open),
            plus,
            page.getByTestId('calendar-summary-action'),
          ])
            await checkControl(tile);
          await Promise.all([page.waitForRequest('**/calendar?*'), refreshCalendarDay(page)]);
          await plus.click();
          await checkControl(button(t.day.send));
          await checkControl(button(t.newVisit.title));
          await plus.click();
          const mode = page.getByTestId('calendar-summary-action');
          await mode.click();
          await expect(page.getByTestId('day-summary-screen')).toBeVisible();
          for (const tile of [
            page.getByRole('button', { name: new RegExp(t.day.windows + '$') }),
            ...(role === 'owner' ? [page.getByTestId('clients-now')] : []),
          ])
            await checkControl(tile, null);
          await page.getByTestId('day-summary-back').click();
          // The last visit of the day is reached in the calendar, not in the summary.
          await checkVisit(page);
          await expect(page.locator('body')).not.toContainText(/undefined|NaN/);
          await openWeek(page);
          await button(t.week.open).click();
          await expectAuditTextFits(page.getByRole('heading', { name: t.week.open }));
          await expectAuditTextFits(button(t.week.back));
          await expectAuditTextFits(
            page.getByLabel(
              dayTitle('2026-12-14', locale) + ' – ' + dayTitle('2026-12-20', locale),
            ),
          );
          for (const segment of [button(t.week.title), button(t.week.month)]) {
            const box = await reveal(segment);
            expect(box.height).toBeGreaterThanOrEqual(44);
            expect(box.width).toBeGreaterThanOrEqual(44);
            await expectAuditTextFits(segment);
          }
          const today = page.getByTestId('load-day-' + date);
          await expect(today).toHaveAccessibleName(
            new RegExp(dayTitle(date, locale) + ' · ' + t.week.today),
          );
          await reveal(today);
          await expectAuditTextFits(today);
          await page.getByTestId('load-' + date + '-15').click();
          await expect(page.getByTestId('calendar-visit-15')).toBeInViewport({ ratio: 1 });
          await checkVisit(page);
          await openWeek(page);
          await button(t.week.open).click();
          await today.click();
          await plus.click();
          await button(t.blocks.add).click();
          const b = t.blocks;
          for (let i = 0; i < 4; i++) await button(b.to + ': ' + b.earlier).click();
          await button(b.save).click();
          const end = page.getByRole('group', { name: b.to, exact: true });
          const reason = page.getByRole('textbox', { name: b.reason });
          for (const [field, message] of [
            [end, b.badRange],
            [reason, b.reasonRequired],
          ] as const) {
            await expect(field).toHaveAttribute('aria-invalid', 'true');
            await expect(field).toHaveAccessibleDescription('! ' + message);
            const error = page.getByText('! ' + message, { exact: true });
            await expectAuditTextFits(error);
            const input = await reveal(field);
            const gap = (await error.boundingBox())!.y - input.y - input.height;
            expect(gap).toBeGreaterThanOrEqual(-1);
            expect(gap).toBeLessThan(44);
          }
          await button(b.to + ': ' + b.later).click();
          await reason.fill('Lunch');
          for (const field of [end, reason])
            await expect(field).not.toHaveAttribute('aria-invalid', 'true');
        });
      }
    });
  }
}
