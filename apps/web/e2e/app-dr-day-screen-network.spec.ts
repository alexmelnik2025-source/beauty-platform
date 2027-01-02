import { expect, test, type Route } from '@playwright/test';
import { dayTitle } from '../../mobile-business/src/day';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openWeek } from './calendar-panel';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
const preview = useAuditPreview();

test('a stalled day can be retried and a late day cannot replace the selection', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-21T09:00:00Z') });
  await installAuditSession(page, 'staff');
  let reads = 0;
  let previous: Route | undefined;
  await page.route('**' + auditBase + '/calendar?*', (route) => {
    const date = new URL(route.request().url()).searchParams.get('from');
    if (date === '2026-12-21' && ++reads === 1) return;
    if (date === '2026-12-22') {
      previous = route;
      return;
    }
    return route.fallback();
  });
  await page.goto(preview());
  await expect.poll(() => reads).toBe(1);
  await page.clock.fastForward(16000);
  const banner = page.getByTestId('offline-banner');
  await expect(banner.getByRole('alert')).toHaveText(pl.offline.title);
  await banner.getByRole('button', { name: pl.offline.retry }).click();
  await page.getByTestId('calendar-summary-action').click();
  await expect(page.getByRole('button', { name: '0 · ' + pl.day.windows })).toBeVisible();
  await expect(banner).toHaveCount(0);
  expect(reads).toBe(2);
  await page.getByTestId('day-summary-back').click();
  await openWeek(page);
  await page.getByTestId('day-2026-12-22').click();
  await expect.poll(() => !!previous).toBe(true);
  await page.getByTestId('day-2026-12-23').click();
  await page.getByTestId('calendar-summary-action').click();
  const heading = (date: string) =>
    page.getByRole('heading', { name: 'Podsumowanie dnia, ' + dayTitle(date, 'pl') });
  await expect(heading('2026-12-23')).toBeVisible();
  await previous!.fallback();
  await expect(heading('2026-12-22')).toHaveCount(0);
  await expect(heading('2026-12-23')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
