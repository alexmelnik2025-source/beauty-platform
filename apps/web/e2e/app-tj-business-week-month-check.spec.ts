import { calendarLoadWords } from '../../mobile-business/src/locales/calendarLoadWords';
import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill, LOCALES } from '../../mobile-business/src/i18n';
import { dayTitle } from '../../mobile-business/src/day';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openWeek } from './calendar-panel';

const preview = useAuditPreview();
const today = '2026-12-16';
const past = '2026-11-26';

async function singleLine(label: Locator) {
  await expectAuditTextFits(label);
  expect(
    await label.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return new Set(
        [...range.getClientRects()]
          .filter((r) => r.width)
          .map((r) => Math.round(r.top + r.height / 2)),
      ).size;
    }),
  ).toBe(1);
}

for (const locale of LOCALES)
  for (const width of [320, 390])
    for (const colorScheme of ['light', 'dark'] as const) {
      test.describe(`${locale} ${width}px 130% ${colorScheme}`, () => {
        test.use({
          locale,
          viewport: { width, height: 800 },
          colorScheme,
          isMobile: true,
          hasTouch: true,
        });
        test('load map, retry and historical visits', async ({ page }) => {
          const t = DICTIONARIES[locale];
          const w = t.week;
          await installAuditSession(page, 'owner');
          await page.clock.setFixedTime(new Date(today + 'T10:00:00+01:00'));
          await page.route('**' + auditBase + '/calendar?*', (route) => {
            const params = new URL(route.request().url()).searchParams;
            const from = params.get('from')!;
            const to = params.get('to')!;
            const dates = [today, past].filter((date) => date >= from && date <= to);
            const staff = [
              {
                id: 'a',
                displayName: 'Anna',
                days: dates.map((date) => ({
                  date,
                  intervals: [{ start: '10:00', end: '16:00' }],
                })),
              },
            ];
            const appointments = dates.flatMap((date) =>
              ['confirmed', 'cancelled'].map((status) => ({
                id: date + status,
                date,
                status,
                staff: staff[0],
                service: { name: 'Cut' },
                time: '10:00',
                start: date + 'T10:00:00+01:00',
                end: date + 'T16:00:00+01:00',
              })),
            );
            return route.fulfill({
              json: {
                from,
                to,
                staff,
                appointments,
                blocks: [],
                timeOff: [],
                location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
              },
            });
          });
          await page.goto(preview());
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          const map = page.getByTestId('load-map');
          const day = (date: string) => map.getByTestId('load-day-' + date);
          async function controls(...labels: string[]) {
            for (const label of labels) {
              const box = await button(label).boundingBox();
              expect(box!.width).toBeGreaterThanOrEqual(44);
              expect(box!.height).toBeGreaterThanOrEqual(44);
              expect(box!.x + box!.width).toBeLessThanOrEqual(width);
            }
          }
          const load = button(w.open);
          const week = button(w.title);
          const month = button(w.month);
          await openWeek(page);
          await controls(w.open);
          await singleLine(load.getByText(w.open + ' ›'));
          await load.click();
          await singleLine(week.getByText(w.title));
          await singleLine(month.getByText(w.month));
          expect((await week.boundingBox())!.y).toBe((await month.boundingBox())!.y);
          await expect(week).toHaveAttribute('aria-pressed', 'true');
          await expect(button(calendarLoadWords[locale].backToToday)).toHaveCount(0);
          await expect(day(today)).toHaveAccessibleName(/100%/);
          await controls(w.previous, w.title, w.month, w.next);
          const targets = map.getByRole('button');
          await expect(targets).toHaveCount(49);
          expect(
            await targets.evaluateAll((items) =>
              items
                .filter((item) => {
                  const { width, height } = item.getBoundingClientRect();
                  return width < 44 || height < 44;
                })
                .map((item) => item.getAttribute('aria-label')),
            ),
          ).toEqual([]);
          await expect(map.getByRole('button', { name: /./ })).toHaveCount(49);
          await expect(map.getByTestId('load-' + today + '-15')).toHaveAccessibleName(
            new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(
              new Date(today),
            ) +
              ' 15:00, ' +
              fill(w.busy, { busy: '1', total: '1' }),
          );
          await singleLine(map.getByText('15', { exact: true }).last());
          await singleLine(map.getByText('100%'));
          await expectAuditTextFits(map);
          await expectAuditTextFits(page.getByText(w.mostFree).locator('..'));
          await page.route('**/calendar?from=2026-12-07&to=2026-12-13', (r) => r.abort(), {
            times: 1,
          });
          await button(w.previous).click();
          await expect(page.getByRole('alert')).toHaveText([t.offline.title]);
          await button(t.offline.retry).click();
          await expect(day('2026-12-07')).toBeVisible();
          await expect(page.getByRole('alert')).toHaveCount(0);
          await expect(map).not.toContainText('NaN');
          await expect(map.getByText(w.closed, { exact: true })).toBeVisible();
          await expect(
            day('2026-12-07').locator('[style*="repeating-linear-gradient"]'),
          ).toHaveCount(1);
          await day('2026-12-07').click();
          await openWeek(page);
          await load.click();
          await month.click();
          await expect(month).toHaveAttribute('aria-pressed', 'true');
          await expect(day(today)).toBeVisible();
          const currentDay = day(today).locator('> div');
          await expect(currentDay).toHaveCSS('background-color', 'rgb(47, 85, 212)');
          await expect(currentDay).toHaveCSS('border-top-color', 'rgb(17, 17, 17)');
          await expect(currentDay.getByText('16')).toHaveCSS('color', 'rgb(255, 255, 255)');
          await controls(t.day.previousMonth, w.title, w.month, t.day.nextMonth);
          await button(t.day.previousMonth).click();
          await expect(day(past)).toHaveAccessibleName(new RegExp('^' + dayTitle(past, locale)));
          await expect(page.getByTestId('load-visits-' + past)).toHaveText('1');
          await expectAuditTextFits(map);
          await controls(calendarLoadWords[locale].backToToday);
          await day(past).click();
          await openWeek(page);
          await expect(page.getByTestId('week-' + past)).toBeVisible();
        });
      });
    }
