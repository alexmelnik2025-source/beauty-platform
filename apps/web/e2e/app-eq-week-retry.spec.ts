import { stepCalendarDay } from './calendar-day-navigation';
import { expect, test, type APIRequestContext, type Route } from '@playwright/test';
import { addDays, dayTitle } from '../../mobile-business/src/day';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { weekStart } from '../../mobile-business/src/week';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { serveApp } from './mobile-app';
import { openWeek } from './calendar-panel';

let api: APIRequestContext;
let salon: Awaited<ReturnType<typeof createRoleSalon>>;
let app: Awaited<ReturnType<typeof serveApp>>;

test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({
    baseURL: process.env.API_URL ?? 'http://localhost:4000',
    extraHTTPHeaders: freshAddress(),
  });
  salon = await createRoleSalon(api);
  app = await serveApp('mobile-business');
});
test.afterAll(async () => {
  app?.server.close();
  await api?.dispose();
});

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });

for (const role of ['owner', 'manager', 'staff'] as const) {
  test(
    role + ' can identify the failed week and retry without losing the visible schedule',
    async ({ page }) => {
      const { refreshToken } = await salon.login(role);
      await page.context().setStorageState({
        cookies: [],
        origins: [
          {
            origin: app.url,
            localStorage: [{ name: 'beauty.business.refreshToken', value: refreshToken }],
          },
        ],
      });
      await page.clock.setFixedTime(new Date(salon.today + 'T12:00:00Z'));
      await page.goto(app.url);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const date = addDays(salon.today, 1);
      const monday = weekStart(date);
      const previous = addDays(monday, -7);
      await stepCalendarDay(page, 1);
      await openWeek(page);
      await button('Obłożenie').click();
      const row = page.getByRole('button', { name: new RegExp('^' + dayTitle(date, 'pl')) });
      // A specialist opens "all specialists" too (owner 27.12.2026), so everyone counts both visits.
      const visits = fill(pl.week.visits, { n: '2' });
      await expect(row).toHaveAccessibleName(new RegExp(visits));

      const range = `**/calendar?from=${previous}&to=${addDays(previous, 6)}`;
      await page.route(range, (route) => route.abort(), { times: 1 });
      await button(pl.week.previous).click();
      const error = page.getByTestId('offline-banner').getByRole('alert');
      await expect(error).toHaveText(pl.offline.title);
      await expect(
        page.getByLabel(`${dayTitle(monday, 'pl')} – ${dayTitle(addDays(monday, 6), 'pl')}`),
      ).toBeVisible();
      await expect(row).toHaveAccessibleName(new RegExp(visits));

      let capture!: (route: Route) => void;
      const retry = new Promise<Route>((resolve) => {
        capture = resolve;
      });
      await page.route(range, capture, { times: 1 });
      await button(pl.offline.retry).click();
      const delayed = await retry;
      await button(pl.week.next).click();
      await expect(row).toHaveAccessibleName(new RegExp(visits));
      const finished = page.waitForEvent('requestfinished', (req) => req === delayed.request());
      await delayed.continue();
      await finished;
      await expect(error).toHaveCount(0);
      await expect(row).toHaveAccessibleName(new RegExp(visits));
      await button(pl.week.previous).click();
      await expect(
        page.getByRole('button', { name: new RegExp('^' + dayTitle(previous, 'pl')) }),
      ).toHaveAccessibleName(new RegExp(pl.week.free));
    },
  );
}
