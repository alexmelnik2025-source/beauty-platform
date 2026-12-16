import { test, expect } from '@playwright/test';
import { installAuditSession, auditBase } from './audit-business';
import { serveApp } from './mobile-app';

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
        await page.addStyleTag({
          content: '[data-testid="calendar-header"] [dir="auto"] {font-size:130% !important}',
        });
        const dateButton = header.getByRole('button', { name: 'Dziś', exact: true });
        const filter = header.getByRole('button', { name: /Specjalista/i });
        const mode = header.getByRole('button', { name: 'Lista / Siatka' });
        await expect(header.getByRole('button')).toHaveCount(6);
        await expect(dateButton).toContainText('Dziś ⌄');
        const boxes = await Promise.all(
          [dateButton, filter, mode].map(async (el) => (await el.boundingBox())!),
        );
        expect(boxes[0]!.x + boxes[0]!.width).toBeLessThanOrEqual(boxes[1]!.x);
        expect(boxes[2]!.x + boxes[2]!.width).toBeLessThanOrEqual(width);
        expect(Math.max(...boxes.map((b) => b.y))).toBeLessThan(
          Math.min(...boxes.map((b) => b.y + b.height)),
        );
        const strip = (await page.getByTestId('week-' + date).boundingBox())!;
        const input = await page.context().newCDPSession(page);
        const point = { x: strip.x + strip.width - 30, y: strip.y + strip.height / 2 };
        await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
        for (const dx of [20, 50, 80, 110])
          await input.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ ...point, x: point.x - dx }],
          });
        await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await input.detach();
        await expect(page.getByTestId('week-2026-12-19')).toBeVisible();
        await expect(header.getByRole('button', { name: 'Dziś', exact: true })).toHaveCount(0);
        await page.getByTestId('calendar-date').click();
        await page
          .getByTestId('calendar-sheet')
          .getByRole('button', { name: 'Dziś', exact: true })
          .click();
        await dateButton.click();
        await page.getByTestId('pick-2026-12-13').click();
        await expect(header.getByText('13 grudnia ⌄')).toBeVisible();
        await page.getByTestId('day-2026-12-13').click();
        await page.getByTestId('pick-' + date).click();
        await filter.click();
        await page.getByTestId('calendar-filter').getByRole('button', { name: 'Anna' }).click();
        await expect(filter).toHaveAccessibleName(/Anna/);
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
        await expect(mode).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByTestId('calendar-visit-paid')).toHaveCount(0);
        const row = page.getByRole('button', { name: /Klient paid · Strzyżenie/ });
        await expect(row).toContainText('Matcha');
        await expect(row).not.toContainText(/600100200|Potwierdzona|private note|Anna/);
        await mode.click();
        await expect(page.getByTestId('calendar-visit-paid')).toBeVisible();
      } finally {
        app.server.close();
      }
    });
  });
}
