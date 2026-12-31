import { openClientTab } from './client-tabs';
import { expect, test } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test('pickup and visit actions at ' + width + 'px with large Polish text', async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'oq'));
    const visit = {
      id: 'oq',
      time: '10:00',
      date: '2099-12-10',
      start: '2099-12-10T09:00:00Z',
      end: '2099-12-10T09:30:00Z',
      changeableUntil: '2099-12-09T09:00:00Z',
      status: 'confirmed',
      canChange: true,
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      salon: { name: 'Salon OQ', slug: 'oq', addressLine: 'Prosta 1', city: 'Warszawa' },
      staff: { displayName: 'Ola' },
      service: { name: 'Strzyżenie', priceGrosze: 6000, durationMinutes: 30 },
      coupons: [],
      discountGrosze: 0,
    };
    const reply = (path: string, json: unknown) =>
      page.route('**/v1/client/' + path, (route) => route.fulfill({ json }));
    await reply('me', { email: 'oq@example.test', locale: 'pl' });
    await reply('appointments?scope=upcoming', { items: [visit] });
    await reply('appointments?scope=past', { items: [] });
    await reply('waitlist', { items: [] });
    await reply('appointments/oq', visit);
    await reply('appointments/oq/photos', { items: [] });
    await reply('appointments/oq/coupons', { available: [], applied: [] });
    await reply('appointments/oq/products', {
      currency: 'PLN',
      totalGrosze: 4500,
      available: [],
      reservations: [
        {
          id: 'a',
          productId: 'shampoo',
          status: 'reserved',
          name: 'Szampon',
          quantity: 2,
          unitPriceGrosze: 1500,
          totalGrosze: 3000,
        },
        {
          id: 'b',
          productId: 'oil',
          status: 'reserved',
          name: 'Olejek',
          quantity: 1,
          unitPriceGrosze: 1500,
          totalGrosze: 1500,
        },
      ],
    });
    const calendarUrl = app.url + '/visit.ics';
    await reply('appointments/oq/calendar-link', { url: calendarUrl });
    await page.goto(app.url);
    await openClientTab(page, 'visits');
    await enlargeText(page.getByRole('heading', { name: 'Moje wizyty', exact: true }), width);
    for (const name of ['Minione', 'Zamówienia']) {
      await expect(page.getByRole('tab', { name, exact: true })).toHaveText(name);
    }
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const row = button('10:00 Strzyżenie, Salon OQ');
    await expect(row).toBeVisible();
    await expect(button('Produkty do odbioru')).toHaveCount(0);
    const move = button('Zmień termin');
    await expect(move).toHaveCount(0);
    await expect(page.getByText('Szampon × 2')).toHaveCount(0);
    await row.click();
    const products = page.getByRole('region', { name: 'Produkty do odbioru' });
    await expect(products).toContainText('Szampon × 2');
    await expect(products).toContainText('Olejek');
    // The two changes are filled soft buttons; the ways to the salon are outlined.
    await expect(move).toHaveCSS('border-top-width', '0px');
    await expect(button('Trasa')).toHaveCSS('border-top-width', '1px');
    await expect(button('Trasa')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    for (const [label, success, url] of [
      ['Do kalendarza', 'Otwarto plik kalendarza.', calendarUrl],
      ['Trasa', 'Otwarto trasę.', 'https://www.google.com/maps/dir/'],
    ] as const) {
      const action = button(label);
      await page.evaluate(() => {
        window.open = () => null;
      });
      await action.scrollIntoViewIfNeeded();
      await action.hover();
      await page.mouse.down();
      try {
        await expect(action).toHaveCSS('opacity', '0.6');
      } finally {
        await page.mouse.up();
      }
      await expect(page.getByRole('alert')).toHaveText('Nie udało się otworzyć linku.');
      await page.evaluate(() => {
        window.open = (url) => {
          document.documentElement.dataset.lastOpened = String(url);
          return window;
        };
      });
      await action.click();
      await expect(page.getByRole('status')).toHaveText(success);
      await expect(page.getByRole('alert')).toHaveCount(0);
      expect(await page.locator('html').getAttribute('data-last-opened')).toContain(url);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  });
}
