import { expect, test } from '@playwright/test';
import { formatDay } from '../../mobile-client/src/format';
import { pl } from '../../mobile-client/src/locales/pl';
import { serveApp } from './mobile-app';
import { windowControls } from './waitlist-window-controls';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test(`Polish waitlist offers days according to the entire service duration at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const date = '2026-12-15';
    await page.clock.setFixedTime(new Date(date + 'T09:00:00Z'));
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'rh-client'));
    const service = {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Strzyżenie',
      priceGrosze: 7000,
      priceFromGrosze: 7000,
      priceToGrosze: 7000,
      durationMinutes: 30,
    };
    const staff = {
      id: 'ola',
      displayName: 'Ola',
      serviceIds: [service.id],
      languages: [],
      prices: [],
    };
    const base = '**/v1/public/locations/studio';
    await page.route('**/v1/client/me', (route) =>
      route.fulfill({ json: { email: 'anna@example.com', locale: 'pl' } }),
    );
    await page.route('**/v1/client/appointments?scope=*', (route) =>
      route.fulfill({ json: { items: [] } }),
    );
    await page.route(base, (route) =>
      route.fulfill({
        json: {
          name: 'Studio',
          slug: 'studio',
          currency: 'PLN',
          timezone: 'Europe/Warsaw',
          services: [service],
          staff: [staff],
        },
      }),
    );
    await page.route(base + '/availability?*', (route) =>
      route.fulfill({
        json: {
          durationMinutes: 45,
          slots: [{ date, time: '18:30', start: date + 'T17:30:00Z', staffIds: ['ola'] }],
        },
      }),
    );
    const writes: unknown[] = [];
    await page.route('**/v1/client/waitlist/locations/studio', (route) => {
      writes.push(route.request().postDataJSON());
      return route.fulfill({ json: { date, alreadyWaiting: false, status: 'waiting' } });
    });
    await page.goto(app.url + '/pl/b/studio?service=' + service.id);
    await page.getByRole('button', { name: pl.waitlist.open }).click();
    const panel = page.getByRole('region', { name: pl.waitlist.title });
    const hours = windowControls(panel);
    const day = panel.getByRole('button', {
      name: pl.waitlist.wait + ': ' + formatDay(date, 'pl'),
      exact: true,
    });
    await expect(hours.toggle).not.toBeChecked();
    await expect(day).toHaveCount(0);
    await hours.toggle.check();
    await expect(day).toBeVisible();
    await hours.pick('to', '19:30');
    await expect(day).toHaveCount(0);
    await hours.pick('from', '23:30');
    await hours.pick('to', '24:00');
    await panel.getByRole('textbox', { name: pl.book.name }).fill('Anna');
    await day.click();
    await expect(day).toHaveAttribute('aria-pressed', 'true');
    expect(writes).toEqual([
      {
        name: 'Anna',
        serviceId: service.id,
        date,
        locale: 'pl',
        acceptTerms: true,
        windowFrom: '23:30',
        windowTo: '24:00',
        staffId: 'ola',
      },
    ]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}
