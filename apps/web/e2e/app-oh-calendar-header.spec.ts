import { test, expect } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import { installAuditSession, auditBase, expectAuditTextFits } from './audit-business';
import { serveApp } from './mobile-app';
import { openMonth, openWeek } from './calendar-panel';

for (const width of [320, 390]) {
  test.describe(width + ' px', () => {
    test.use({ locale: 'pl', hasTouch: true, isMobile: true, viewport: { width, height: 820 } });
    test('date picker, staff filter and status colours in both calendar views', async ({
      page,
    }) => {
      const date = '2026-12-12';
      await installAuditSession(page, 'owner');
      await page.clock.setFixedTime(new Date(date + 'T10:30:00+01:00'));
      const staff = {
        id: 'staff',
        displayName: 'Anna',
        days: [{ date, intervals: [{ start: '09:00', end: '14:00' }] }],
      };
      const visits = ['paid', 'current', 'confirmed', 'new'].map((id, i) => {
        const hour = String(9 + i).padStart(2, '0');
        const time = hour + ':00';
        return {
          id,
          staff,
          date,
          time,
          start: date + 'T' + time + ':00+01:00',
          end: date + 'T' + hour + ':55:00+01:00',
          status: 'confirmed',
          paidAt: i === 0 ? date + 'T09:56:00+01:00' : null,
          awaitingApproval: i === 3,
          service: { name: 'Strzyżenie' },
          customer: { name: 'Klient ' + id, phone: '600100200' },
          note: 'private note',
          wishes: { drinkName: 'Matcha' },
        };
      });
      await page.route('**' + auditBase + '/calendar?**', (r) => {
        const day = new URL(r.request().url()).searchParams.get('from');
        return r.fulfill({
          json: {
            from: day,
            to: day,
            location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
            staff: [staff],
            appointments: visits,
            blocks: [],
            timeOff: [],
          },
        });
      });
      const app = await serveApp('mobile-business');
      try {
        await page.goto(app.url);
        const header = page.getByTestId('calendar-header');
        const dateButton = header.getByRole('button', { name: /^Dziś · / });
        await enlargeText(dateButton.getByText(/⌄/), width);
        const filter = page.getByTestId('calendar-filter');
        const mode = header.getByTestId('calendar-summary-action');
        await expect(header.getByRole('button')).toHaveCount(3);
        await openWeek(page);
        await expect(header.getByRole('button', { name: 'Obłożenie', exact: true })).toHaveText(
          'Obłożenie ›',
        );
        await expect(
          header.getByRole('button', { name: /Specjalista|Lista \/ Siatka/ }),
        ).toHaveCount(0);
        await expect(dateButton).toContainText('Sobota, 12 grudnia ⌃');
        const summary = header.getByTestId('calendar-summary');
        await expect(mode).toHaveAccessibleName(/^Otwórz · Podsumowanie dnia · 4 wizyty/);
        await expect(summary).toHaveText(/^4 wizyty.*›$/);
        await expectAuditTextFits(header);
        await expectAuditTextFits(filter);
        await expect(filter.getByRole('button', { pressed: true })).toHaveText('Wszyscy');
        const boxes = await Promise.all(
          [dateButton, summary, filter].map(async (el) => (await el.boundingBox())!),
        );
        expect(boxes[0]!.y + boxes[0]!.height).toBeLessThanOrEqual(boxes[1]!.y);
        expect(boxes[1]!.y + boxes[1]!.height).toBeLessThanOrEqual(boxes[2]!.y);
        expect(boxes[2]!.x + boxes[2]!.width).toBeLessThanOrEqual(width);
        await openWeek(page);
        const strip = (await page.getByTestId('week-' + date).boundingBox())!;
        const input = await page.context().newCDPSession(page);
        const point = { x: strip.x + strip.width - 30, y: strip.y + strip.height / 2 };
        await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
        // Past the middle, then the finger rests: a browser on a busy machine reads the speed of a
        // quick flick at random, and turns no week or two.
        for (const part of [0.15, 0.3, 0.45, 0.6])
          await input.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ ...point, x: point.x - strip.width * part }],
          });
        await page.waitForTimeout(300);
        await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await input.detach();
        await expect(page.getByTestId('week-2026-12-19')).toBeVisible();
        await expect(header.getByRole('button', { name: /^Dziś · / })).toHaveCount(0);
        await openMonth(page);
        await page
          .getByTestId('calendar-sheet')
          .getByRole('button', { name: 'Dziś', exact: true })
          .click();
        await openMonth(page);
        await page.getByTestId('pick-2026-12-13').click();
        await expect(header.getByText('Niedziela, 13 grudnia ⌃')).toBeVisible();
        await page.getByTestId('day-2026-12-13').click();
        await page.getByTestId('pick-' + date).click();
        await page.getByTestId('calendar-filter').getByRole('button', { name: 'Anna' }).click();
        await expect(filter.getByRole('button', { pressed: true })).toHaveAccessibleName(/Anna/);
        for (const [i, color] of [
          'rgb(236, 235, 231)',
          'rgb(25, 25, 25)',
          'rgb(255, 255, 255)',
          'rgb(255, 240, 223)',
        ].entries()) {
          const block = page.getByTestId('calendar-visit-' + visits[i]!.id);
          await expect(block).toHaveCSS('background-color', color);
          await expect(block).toContainText('Klient ' + visits[i]!.id);
          await expect(block).not.toContainText(/600100200|Potwierdzona|private note|Anna/);
        }
        await expect(page.getByTestId('calendar-visit-new')).toContainText('Nowa · potwierdź');
        await mode.click();
        await expect(mode).toBeHidden();
        await expect(page.getByTestId('day-summary-back')).toHaveText('‹ Kalendarz');
        await expectAuditTextFits(page.getByTestId('day-summary-screen'));
        await expect(page.getByTestId('calendar-visit-paid')).toBeHidden();
        // No list of visits here, so nothing private of theirs either.
        await expect(page.getByTestId('day-summary-screen')).not.toContainText(
          /Klient|600100200|private note/,
        );
        await page.getByTestId('day-summary-back').click();
        await expect(page.getByTestId('calendar-visit-paid')).toBeVisible();
      } finally {
        app.server.close();
      }
    });
  });
}
