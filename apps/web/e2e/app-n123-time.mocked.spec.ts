import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  salon,
  useAuditPreview,
} from './audit-business';
import { stepCalendarDay } from './calendar-day-navigation';
import { openWeek } from './calendar-panel';

const preview = useAuditPreview();

// Each appointment lasts 30 real minutes. The phone stays on UTC throughout.
const cases = [
  {
    date: '2024-03-31',
    next: '2024-04-01',
    offset: '+01:00',
    time: '01:45',
    start: '2024-03-31T00:45:00Z',
    end: '2024-03-31T01:15:00Z',
    span: '01:45 GMT+1–03:15 GMT+2',
  },
  {
    date: '2024-10-27',
    next: '2024-10-28',
    offset: '+02:00',
    time: '02:45',
    start: '2024-10-27T00:45:00Z',
    end: '2024-10-27T01:15:00Z',
    span: '02:45 GMT+2–02:15 GMT+1',
  },
  {
    date: '2024-02-29',
    next: '2024-03-01',
    offset: '+01:00',
    time: '23:45',
    start: '2024-02-29T22:45:00Z',
    end: '2024-02-29T23:15:00Z',
    span: '23:45–00:15',
  },
];

for (const locale of ['pl', 'de'] as const)
  for (const width of [320, 390])
    for (const colorScheme of ['light', 'dark'] as const)
      test.describe(`N123 ${locale} ${width}px ${colorScheme}`, () => {
        test.use({
          locale,
          colorScheme,
          timezoneId: 'UTC',
          isMobile: true,
          viewport: { width, height: 800 },
        });
        for (const { date, next, offset, time, start, end, span } of cases)
          test(`Warsaw midnight and visit on ${date} ${span}`, async ({ page }) => {
            const t = DICTIONARIES[locale];
            await installAuditSession(page, 'owner');
            // Midnight is still the previous date on the phone.
            await page.clock.setFixedTime(new Date(date + 'T00:00:00' + offset));
            const visit = {
              id: 'night',
              date,
              time,
              start,
              end,
              durationMinutes: 30,
              status: 'confirmed',
              version: 1,
              priceGrosze: 5000,
              tipGrosze: 0,
              paidAt: null,
              staff: { id: 'staff', displayName: 'Ada' },
              service: { id: 'cut', name: 'Cut' },
              customer: null,
            };
            await page.route('**' + auditBase + '/calendar?*', (route) => {
              const params = new URL(route.request().url()).searchParams;
              const from = params.get('from')!;
              const to = params.get('to')!;
              return route.fulfill({
                json: {
                  from,
                  to,
                  location: salon,
                  staff: [],
                  blocks: [],
                  timeOff: [],
                  appointments: from <= date && date <= to ? [visit] : [],
                },
              });
            });
            const reply = (path: string, json: unknown) =>
              page.route('**' + auditBase + path, (route) => route.fulfill({ json }));
            await reply('/appointments/night', visit);
            await reply('/appointments/night/photos', { items: [] });
            await reply('/appointments/night/reservations', { reservations: [], toHandGrosze: 0 });
            await reply('/waitlist?*', { items: [] });
            await page.goto(preview());
            await expect(page.getByTestId('calendar-date')).toHaveAccessibleName(
              new RegExp('^' + t.day.today),
            );
            await openWeek(page);
            await expect(page.getByTestId('day-' + date)).toHaveAttribute('aria-pressed', 'true');
            const card = page.getByRole('button', { name: new RegExp(time + ' .*Cut') });
            await card.click();
            await expectAuditTextFits(page.getByRole('heading', { name: span, exact: true }));
            await page.getByRole('button', { name: t.visit.back, exact: true }).click();
            await expect(card).toBeVisible();
            await stepCalendarDay(page, 1);
            await expect(page.getByTestId('day-' + next)).toHaveAttribute('aria-pressed', 'true');
            await expect(page.getByText(t.day.empty, { exact: true })).toBeVisible();
            await expect(card).toHaveCount(0);
          });
      });
