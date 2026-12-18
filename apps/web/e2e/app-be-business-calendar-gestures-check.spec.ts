import { expect, test } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { enlargeText } from './app-audit-client-fixture';
import { pl } from '../../mobile-business/src/locales/pl';

const url = useAuditPreview();
const date = '2026-12-15';
for (const width of [320, 390]) {
  test.describe(width + 'px', () => {
    test.use({
      viewport: { width, height: 844 },
      hasTouch: true,
      isMobile: true,
      locale: 'pl-PL',
      colorScheme: 'dark',
      reducedMotion: 'reduce',
    });
    for (const count of [1, 8]) {
      test(
        count + ' staff at 130% keep slot gestures separate from tab swipes',
        async ({ page }) => {
          await installAuditSession(page, 'owner');
          await page.clock.setFixedTime(new Date(date + 'T08:00:00Z'));
          const staff = Array.from({ length: count }, (_, i) => ({
            id: 's' + i,
            displayName: 'Anna ' + i,
            active: true,
            sortOrder: i,
            locationId: 'loc',
            days: [{ date, intervals: i === 7 ? [] : [{ start: '09:00', end: '12:00' }] }],
          }));
          await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: staff }));
          await page.route('**' + auditBase + '/calendar?**', (r) =>
            r.fulfill({
              json: {
                from: date,
                to: date,
                location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
                staff,
                blocks: [],
                timeOff: [],
                appointments: [
                  {
                    id: 'solo',
                    staff: null,
                    date,
                    time: '10:00',
                    start: date + 'T10:00:00+01:00',
                    end: date + 'T11:00:00+01:00',
                    status: 'confirmed',
                    service: { name: 'Cut' },
                    customer: { name: 'Ewa BE' },
                  },
                ],
              },
            }),
          );
          await page.goto(url());
          const grid = page.getByTestId('calendar-columns');
          const columns = grid.getByTestId(/^calendar-column-/);
          await expect(columns).toHaveCount(count);
          await enlargeText(columns.first().getByText('Anna 0', { exact: true }), width);
          await expect(page.getByRole('heading', { name: 'Bez specjalisty' })).toHaveCount(1);
          await expect(page.getByRole('button', { name: /Ewa BE/ })).toHaveCount(1);
          const slot = columns.first().getByRole('button', { name: /^Wolny czas/ });
          await expect(slot).toBeInViewport();
          const touch = await page.context().newCDPSession(page);
          async function drag(x: number, y: number, dx: number) {
            await touch.send('Input.dispatchTouchEvent', {
              type: 'touchStart',
              touchPoints: [{ x, y }],
            });
            for (let i = 1; i <= 5; i++)
              await touch.send('Input.dispatchTouchEvent', {
                type: 'touchMove',
                touchPoints: [{ x: x + (dx * i) / 5, y }],
              });
          }
          const release = () =>
            touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          const box = (await slot.boundingBox())!;
          await drag(box.x + 85, box.y + 30, -75);
          await release();
          const calendar = page.getByRole('tab', { name: pl.navigation.calendar, exact: true });
          await expect(calendar).toHaveAttribute('aria-selected', 'true');
          await expect(columns.first().getByRole('button', { name: pl.touch.visit })).toHaveCount(
            0,
          );
          if (count > 1) {
            await expect.poll(() => grid.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
            const last = columns.last().getByRole('button', { name: 'Anna 7 · Nie pracuje' });
            await last.scrollIntoViewIfNeeded();
            await expectAuditTextFits(last);
            await expect(columns.last().getByTestId(/^free-/)).toHaveCount(0);
          }
          const header = page.getByTestId('calendar-date');
          const before = (await header.boundingBox())!;
          await drag(260, before.y + before.height / 2, -175);
          await expect(calendar).toHaveAttribute('aria-selected', 'true');
          expect((await header.boundingBox())!.x).toBeCloseTo(before.x);
          await release();
          await expect(
            page.getByRole('tab', { name: pl.clients.open, exact: true }),
          ).toHaveAttribute('aria-selected', 'true');
        },
      );
    }
  });
}
