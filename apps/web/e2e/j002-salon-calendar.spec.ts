import type { Location, Service, Staff } from '@beauty/api-client';
import { expect, test, type APIResponse } from '@playwright/test';
import { addDays } from '../../mobile-business/src/day';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { stepCalendarDay } from './calendar-day-navigation';
import { serveApp } from './mobile-app';
import { openWeek } from './calendar-panel';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test.use({ viewport: { width: 320, height: 844 }, isMobile: true });

test('owner opens the booked hour and day from weekly and monthly occupancy', async ({
  page,
  playwright,
}) => {
  const api = await playwright.request.newContext({
    baseURL: process.env.API_URL ?? 'http://localhost:4000',
    extraHTTPHeaders: freshAddress(),
  });
  const app = await serveApp('mobile-business');
  try {
    const salon = await createRoleSalon(api);
    const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
    const [location] = await json<Location[]>(
      await api.get(salon.base + '/locations', { headers }),
    );
    const base = salon.base + '/locations/' + location!.id;
    const date = addDays(salon.today, 1);
    const start = date + 'T10:00:00Z';
    const hour = new Intl.DateTimeFormat('pl-PL', {
      timeZone: 'Europe/Warsaw',
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(start));
    const service = await json<Service>(
      await api.post(base + '/services', {
        headers,
        data: { name: 'Konsultacja', durationMinutes: 60, priceGrosze: 0 },
      }),
    );
    const staff = await json<Staff>(
      await api.post(base + '/staff', {
        headers,
        data: { displayName: 'Aleksandra ' + 'Nowak'.repeat(13), serviceIds: [service.id] },
      }),
    );
    await expect(
      await api.put(base + '/staff/' + staff.id + '/working-hours', {
        headers,
        data: {
          days: [
            {
              weekday: new Date(start).getUTCDay() || 7,
              intervals: [{ start: '09:00', end: '17:00' }],
            },
          ],
        },
      }),
    ).toBeOK();
    const visit = await json<{ id: string }>(
      await api.post(base + '/appointments', {
        headers,
        data: {
          staffId: staff.id,
          serviceId: service.id,
          start,
          customer: { name: 'Joanna', phone: '+48500600933' },
        },
      }),
    );

    await seedBusinessLocale(page);
    await page.addInitScript(
      (token) => localStorage.setItem('beauty.business.refreshToken', token),
      (await salon.login('owner')).refreshToken,
    );
    await page.clock.setFixedTime(new Date(date + 'T07:00:00Z'));
    await page.goto(app.url);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await openWeek(page);
    const load = button('Obłożenie');
    const map = page.getByTestId('load-map');
    const day = map.getByTestId('load-day-' + date);
    const cell = map.getByTestId('load-' + date + '-' + hour);
    const booking = page.getByTestId('calendar-visit-' + visit.id);
    const checkWidth = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    };
    // Two 30-minute cuts and a free hour occupy 120 of 1440 scheduled minutes.
    await load.click();
    await expect(day).toHaveAccessibleName(/wizyty: 3 .* 8%$/);
    await expect(cell).toHaveAccessibleName(/zajęte 3 z 3$/);
    await checkWidth();
    await button('Następny tydzień').click();
    await expect(map.getByTestId('load-day-' + addDays(date, 7))).toHaveAccessibleName(
      /Brak wizyt .* 0%$/,
    );
    await button('Poprzedni tydzień').click();
    await cell.click();
    await expect(booking).toBeVisible();
    await expect(
      page.getByRole('button', { name: /EJ Own Client · EJ Cut( · .+)?$/ }),
    ).toBeVisible();

    // Start on a different day so returning to the previous selection cannot pass.
    await stepCalendarDay(page, date.endsWith('-01') ? 1 : -1);
    await load.click();
    await button('Miesiąc').click();
    const first = date.slice(0, 7) + '-01';
    const next = new Date(first + 'T12:00:00Z');
    next.setUTCMonth(next.getUTCMonth() + 1);
    await expect(map.getByTestId(/^load-day-/)).toHaveCount(
      (next.getTime() - Date.parse(first + 'T12:00:00Z')) / 86400000,
    );
    await expect(day).toHaveAccessibleName(/wizyty: 3 .* 8%$/);
    await checkWidth();
    await button('Następny miesiąc').click();
    await expect(map.getByTestId('load-day-' + next.toISOString().slice(0, 10))).toBeVisible();
    await expect(day).toHaveCount(0);
    await button('Poprzedni miesiąc').click();
    await expect(day).toHaveAccessibleName(/wizyty: 3 .* 8%$/);
    await day.click();
    await openWeek(page);
    await expect(page.getByTestId('week-' + date)).toBeVisible();
    await expect(booking).toBeVisible();
    await checkWidth();
  } finally {
    app.server.close();
    await api.dispose();
  }
});
