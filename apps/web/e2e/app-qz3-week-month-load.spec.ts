import { expect, test } from '@playwright/test';
import { addDays } from '../../mobile-business/src/day';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const today = '2026-12-16';
const thursday = '2026-12-17';
const past = '2026-11-26';

for (const width of [320, 390]) {
  test.describe(width + 'px at 130%', () => {
    test.use({
      viewport: { width, height: 800 },
      isMobile: true,
      hasTouch: true,
      locale: 'pl-PL',
      colorScheme: width === 320 ? 'light' : 'dark',
    });
    test('open an hour and a past day, browse weeks and months', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.clock.setFixedTime(new Date(today + 'T10:00:00+01:00'));
      await page.route('**' + auditBase + '/calendar?*', (route) => {
        const params = new URL(route.request().url()).searchParams;
        const from = params.get('from')!;
        const to = params.get('to')!;
        const days: { date: string; intervals: { start: string; end: string }[] }[] = [];
        for (let date = from; date <= to; date = addDays(date, 1)) {
          if (new Date(date).getUTCDay())
            days.push({ date, intervals: [{ start: '08:00', end: '18:00' }] });
        }
        const staff = ['Anna', 'Ola', 'Ela'].map((id) => ({ id, displayName: id, days }));
        const appointments = [past, thursday]
          .filter((d) => d >= from && d <= to)
          .flatMap((date) =>
            staff.map((person, i) => ({
              date,
              id: person.id,
              staff: person,
              service: { name: 'Cut' },
              time: '15:00',
              start: date + 'T15:00:00+01:00',
              end: date + 'T16:00:00+01:00',
              status: i === 2 ? 'cancelled' : date < today ? 'completed' : 'confirmed',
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
      const header = page.getByTestId('calendar-header');
      const map = page.getByTestId('load-map');
      await page.getByTestId('day-' + thursday).click();
      await expect(header.getByText(/^(Dziś|Dzień|Tydzień)$/)).toHaveCount(0);
      const week = button('Widok tygodnia');
      const month = button('Widok miesiąca');
      await expect(week).toHaveText('Tydz.');
      await expect(month).toHaveText('Mies.');
      expect((await week.boundingBox())!.y).toBe((await month.boundingBox())!.y);
      await expectAuditTextFits(header);
      await header.getByTestId('calendar-summary-action').click();
      await week.click();
      const cell = button('czwartek 15:00, zajęte 2 z 3');
      await expect(cell).toBeVisible();
      await expect(button('niedziela 15:00, zamknięte')).toBeVisible();
      await expect(map.getByText('7%')).toBeVisible();
      await expect(map).toHaveCSS(
        'background-color',
        width === 320 ? 'rgb(255, 255, 255)' : 'rgb(32, 36, 33)',
      );
      const color = (date: string, hour: number) =>
        map
          .getByTestId('load-' + date + '-' + hour)
          .evaluate((el) => getComputedStyle(el.firstElementChild!).backgroundColor);
      expect(await color(thursday, 15)).not.toBe(await color(thursday, 14));
      await expect(page.getByText(/Najwięcej wolnego/)).toBeVisible();
      await expectAuditTextFits(map);
      await button('Poprzedni tydzień').click();
      await expect(page.getByTestId('load-day-2026-12-07')).toBeVisible();
      await button('Ten tydzień').click();
      await cell.click();
      await expect(page.getByTestId('week-' + thursday)).toBeAttached();
      await expect(header.getByTestId('calendar-summary-action')).toHaveAttribute(
        'aria-expanded',
        'false',
      );
      await expect(page.getByTestId('calendar-visit-Anna')).toBeInViewport();
      await expect
        .poll(() => page.getByTestId('day-scroll').evaluate((el) => el.scrollTop))
        .toBeGreaterThan(300);
      await month.click();
      await expect(map.getByTestId('load-day-' + today)).toBeVisible();
      await expect(map.getByTestId(/^load-day-/)).toHaveCount(31);
      await expect(map.getByTestId('load-day-' + today).locator('> div')).toHaveCSS(
        'border-top-width',
        '2px',
      );
      const monthColor = (date: string) =>
        map
          .getByTestId('load-day-' + date)
          .evaluate((el) => getComputedStyle(el.firstElementChild!).backgroundColor);
      expect(await monthColor(today)).not.toBe(await monthColor(thursday));
      await expectAuditTextFits(map);
      await button('Poprzedni miesiąc').click();
      const pastDay = page.getByTestId('load-day-' + past);
      await expect(pastDay).toHaveAccessibleName(/wizyty: 2.*7%/);
      await expect(pastDay.getByText('2', { exact: true })).toBeVisible();
      await expect(map.getByTestId(/^load-day-/)).toHaveCount(30);
      await pastDay.click();
      await expect(page.getByTestId('week-' + past)).toBeVisible();
      await month.click();
      await button('Poprzedni miesiąc').click();
      await expect(page.getByTestId('load-day-2026-10-01')).toBeVisible();
      await button('Ten miesiąc').click();
      await page.getByTestId('load-day-' + today).click();
      await expect(page.getByTestId('week-' + today)).toBeVisible();
    });
  });
}
