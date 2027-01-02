import { expect, test } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openDay } from './mobile-app';
import { refreshCalendarDay } from './calendar-day-navigation';
import { openWeek } from './calendar-panel';

const preview = useAuditPreview();
const today = '2026-12-16';
test.use({ isMobile: true, hasTouch: true, locale: 'pl-PL' });
for (const width of [320, 390]) {
  test.describe(width + 'px at 130%', () => {
    test.use({ viewport: { width, height: 740 } });
    test.beforeEach(async ({ page }) => {
      await page.clock.setFixedTime(new Date(today + 'T10:00:00+01:00'));
      await installAuditSession(page, 'owner');
      await page.route('**/notifications/unread-count*', (r) => r.fulfill({ json: { unread: 8 } }));
      await page.route('**' + auditBase + '/waitlist?*', (r) => r.fulfill({ json: { items: [] } }));
      await openDay(page, () => page.goto(preview()));
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      // The day's own line under the date moves the week down when it arrives.
      await expect(page.getByText('0 wizyt', { exact: true })).toBeVisible();
      await openWeek(page);
    });
    test('month opens above the day without moving the week and closes on selection, backdrop, swipe or close', async ({
      page,
    }) => {
      const date = page.getByTestId('calendar-date');
      const week = page.getByTestId('week-' + today);
      const sheet = page.getByTestId('calendar-sheet');
      const before = await week.boundingBox();
      async function openMonth() {
        await page.getByTestId('calendar-month-open').click();
        await expect(sheet).toBeVisible();
        await expect
          .poll(() => sheet.evaluate((el) => Math.round(el.getBoundingClientRect().bottom)))
          .toBe(740);
        await expect
          .poll(() => sheet.evaluate((el) => el.contains(document.activeElement)))
          .toBe(true);
      }
      await openMonth();
      expect(await week.boundingBox()).toEqual(before);
      await expect(sheet.getByRole('heading')).toHaveText('grudzień 2026');
      await expect(sheet.getByTestId('pick-' + today).getByText('16')).toHaveCSS(
        'background-color',
        'rgb(17, 17, 17)',
      );
      await sheet.getByRole('button', { name: 'Następny miesiąc' }).click();
      await expectAuditTextFits(sheet.getByRole('heading'));
      await expect(sheet.getByRole('heading')).toHaveText('styczeń 2027');
      await sheet.getByTestId('pick-2027-01-21').click();
      await expect(sheet).toHaveCount(0);
      await expect(date).toHaveAccessibleName('Czwartek, 21 stycznia');
      await expect(page.getByTestId('week-2027-01-21')).toBeVisible();
      await openMonth();
      await sheet.getByRole('button', { name: 'Poprzedni miesiąc' }).click();
      await expect(sheet.getByTestId('pick-' + today).getByText('16')).toHaveCSS(
        'border-top-color',
        'rgb(17, 17, 17)',
      );
      await sheet.getByRole('button', { name: 'Zamknij', exact: true }).click();
      await expect(sheet).toHaveCount(0);
      await openMonth();
      await page.touchscreen.tap(35, 40);
      await expect(sheet).toHaveCount(0);
      await openMonth();
      const heading = sheet.getByRole('heading');
      const box = (await heading.boundingBox())!;
      const session = await page.context().newCDPSession(page);
      for (const dy of [0, 20, 45, 75, 105]) {
        await session.send('Input.dispatchTouchEvent', {
          type: dy ? 'touchMove' : 'touchStart',
          touchPoints: [{ x: box.x + box.width / 2, y: box.y + dy }],
        });
      }
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await session.detach();
      await expect(sheet).toHaveCount(0);
      await expect(date).toHaveAccessibleName('Czwartek, 21 stycznia');
      await openMonth();
      await sheet.getByRole('button', { name: 'Dziś', exact: true }).click();
      await expect(sheet).toHaveCount(0);
      await expect(date).toHaveAccessibleName(/^Dziś · /);
    });
    test('the forecast fits at large text size and counts a returning client once', async ({
      page,
    }) => {
      const staff = {
        id: 'a',
        displayName: 'Anna',
        active: true,
        days: [{ date: today, intervals: [{ start: '09:00', end: '14:00' }] }],
      };
      const time = (hhmm: string) => today + 'T' + hhmm + ':00+01:00';
      const visit = {
        date: today,
        staff,
        customer: { id: 'client', name: 'Jan' },
        service: { name: 'Strzyżenie' },
      };
      await page.getByTestId('calendar-summary-action').click();
      await expect(page.getByRole('button', { name: '0 · wolne okna' })).toBeVisible();
      // Only now: the first read of the day may still be on its way when the calendar shows.
      await page.route('**' + auditBase + '/calendar?*', (route) =>
        route.fulfill({
          json: {
            from: today,
            to: today,
            location: {
              id: 'loc',
              currency: 'PLN',
              timezone: 'Europe/Warsaw',
              slotStepMinutes: 15,
            },
            staff: [staff],
            timeOff: [],
            blocks: [],
            appointments: [
              {
                ...visit,
                id: '1',
                time: '09:00',
                start: time('09:00'),
                end: time('09:45'),
                status: 'completed',
                priceGrosze: 12500,
              },
              {
                ...visit,
                id: '2',
                time: '11:00',
                start: time('11:00'),
                end: time('11:30'),
                status: 'confirmed',
                priceGrosze: 9000,
              },
            ],
          },
        }),
      );
      await refreshCalendarDay(page);
      await expect(page.getByRole('group', { name: 'Klienci (1)' })).toBeVisible();
      await expect(page.getByText('Przyszło 1 z 2 · zarobione ~125,00 zł')).toBeVisible();
      const forecast = page.getByText('~215,00 zł', { exact: true });
      await expectAuditTextFits(forecast);
      expect(
        await forecast.evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return range.getClientRects().length;
        }),
      ).toBe(1);
    });
    test('day tiles, pull to refresh, three actions and the unread bell', async ({ page }) => {
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.getByTestId('calendar-summary-action').click();
      const windows = button('0 · wolne okna');
      const waiting = button('0 · na liście oczekujących');
      await expectAuditTextFits(windows);
      await expectAuditTextFits(waiting);
      const left = (await windows.boundingBox())!,
        right = (await waiting.boundingBox())!;
      expect(left.y).toBe(right.y);
      expect(left.height).toBeGreaterThanOrEqual(44);
      expect(left.x + left.width).toBeLessThan(right.x);
      await windows.click();
      await expect(page.getByText('Brak wolnych okien')).toBeVisible();
      await waiting.click();
      await expect(page.getByRole('heading', { name: 'Lista oczekujących (0)' })).toBeVisible();
      await Promise.all([page.waitForRequest('**/calendar?*'), refreshCalendarDay(page)]);
      await page.getByTestId('day-summary-back').click();
      for (const label of [
        'Pracują',
        'Udostępnij plan dnia',
        'Odśwież',
        'Zablokowany czas',
        'Wizyty (0)',
      ])
        await expect(page.getByText(label, { exact: true })).toHaveCount(0);
      await button('Działania kalendarza').click();
      await expect(page.getByTestId('calendar-actions').getByRole('button')).toHaveCount(3);
      for (const name of ['Nowa wizyta', 'Zablokuj czas', 'Wyślij plan dnia'])
        await expectAuditTextFits(button(name));
      await button('Działania kalendarza').click();
      await button('Powiadomienia (8)').click();
      await expect(page.getByRole('heading', { name: 'Powiadomienia', exact: true })).toBeVisible();
    });
  });
}
