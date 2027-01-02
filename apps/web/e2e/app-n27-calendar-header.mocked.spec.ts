import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openMonth } from './calendar-panel';

const preview = useAuditPreview();
const date = '2027-01-02';
const t = DICTIONARIES.pl;
const people = ['Ilian', 'Alex', 'Ilya', 'Nazar', 'Max'].map((displayName, i) => ({
  id: 's' + i,
  displayName,
  sortOrder: i,
  active: true,
  userId: i === 3 ? 'user' : null,
  locationId: 'loc',
  serviceIds: [],
}));

async function open(page: Page, role: 'owner' | 'staff', size: number) {
  await installAuditSession(page, role, role === 'staff' ? { viewAllAppointments: true } : {});
  await page.addInitScript(() => localStorage.setItem('beauty.business.locale', 'pl'));
  await page.clock.setFixedTime(new Date(date + 'T13:20:00Z'));
  await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: people }));
  await page.route('**' + auditBase + '/calendar?**', (r) => {
    const from = new URL(r.request().url()).searchParams.get('from')!;
    return r.fulfill({
      json: {
        from,
        to: from,
        staff: people.map((p) => ({
          ...p,
          days: [{ date: from, intervals: [{ start: '10:00', end: '18:00' }] }],
        })),
        appointments: people.map((p, i) => ({
          id: 'v' + i,
          staff: { id: p.id, displayName: p.displayName },
          date: from,
          time: 10 + i + ':00',
          start: `${from}T${10 + i}:00:00+01:00`,
          end: `${from}T${11 + i}:00:00+01:00`,
          status: 'confirmed',
          version: 1,
          service: { id: 'cut', name: 'Strzyżenie' },
          customer: { id: 'c' + i, name: 'Klient ' + i, phone: null, email: null },
          priceGrosze: role === 'owner' ? 22000 : null,
          paidAt: null,
          durationMinutes: 60,
          tipGrosze: 0,
          history: [],
          coupons: [],
          reservedProducts: [],
        })),
        blocks: [],
        timeOff: [],
        location: { timezone: 'Europe/Warsaw', currency: 'PLN', slotStepMinutes: 15 },
      },
    });
  });
  await page.goto(preview());
  await expect(page.getByTestId('calendar-columns')).toBeVisible();
  if (size > 100)
    await page.addStyleTag({
      content: `* { -webkit-text-size-adjust: ${size}% !important }`,
    });
}

for (const [width, size] of [
  [390, 100],
  [320, 200],
] as const)
  test.describe(`${width} px, text ${size} %`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, locale: 'pl-PL' });
    for (const role of ['owner', 'staff'] as const)
      test(
        role + ': three rows, the week opens from the date and can be pinned',
        async ({ page }) => {
          await open(page, role, size);
          const header = page.getByTestId('calendar-header');
          const day = page.getByTestId('calendar-date');
          const strip = page.getByTestId('week-pages');
          await expect(day).toHaveAccessibleName('Dziś · Sobota, 2 stycznia');
          await expect(strip).toHaveCount(0);
          await expect(page.getByTestId('calendar-panel')).toHaveCount(0);
          const summary = page.getByTestId('calendar-summary');
          await expect(summary).toContainText(role === 'owner' ? '5 wizyt' : '1 wizyta');
          if (role === 'staff') await expect(summary).not.toContainText('zł');
          const people = page.getByTestId(role === 'owner' ? 'calendar-filter' : 'calendar-scope');
          const rows = await Promise.all(
            [day, summary, people, page.getByTestId('calendar-day')].map(
              async (row) => (await row.boundingBox())!,
            ),
          );
          for (let i = 1; i < rows.length; i++)
            expect(rows[i - 1]!.y + rows[i - 1]!.height).toBeLessThanOrEqual(rows[i]!.y);
          // The grid starts where the third row ends.
          if (size === 100) expect(rows[3]!.y).toBeLessThan(200);
          await expectAuditTextFits(header);
          await page.screenshot({ path: test.info().outputPath('closed.png') });

          await day.click();
          await expect(strip).toBeVisible();
          await expect(page.getByTestId('calendar-hours')).toHaveText('10:00–18:00');
          await expect(page.getByRole('button', { name: t.week.open, exact: true })).toBeVisible();
          await expectAuditTextFits(page.getByTestId('calendar-panel'));
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
          const pin = page.getByTestId('calendar-pin-week');
          await expect(pin).toHaveAttribute('aria-pressed', 'false');
          await pin.click();
          await expect(pin).toHaveAttribute('aria-pressed', 'true');
          await page.screenshot({ path: test.info().outputPath('open.png') });
          await page.getByTestId('day-2027-01-01').click();
          await expect(day).toHaveAccessibleName('Piątek, 1 stycznia');
          await day.click();
          await expect(page.getByTestId('calendar-panel')).toHaveCount(0);
          await expect(strip).toBeVisible();

          // Kept on this device for this person only.
          await page.reload();
          await expect(strip).toBeVisible();
          expect(
            await page.evaluate(() => localStorage.getItem('beauty.business.pinnedWeek.user')),
          ).toBe('1');
          await day.click();
          await pin.click();
          await day.click();
          await expect(strip).toHaveCount(0);
          await openMonth(page);
          await expect(page.getByTestId('calendar-month')).toBeVisible();
        },
      );
  });
