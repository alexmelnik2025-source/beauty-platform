import { expect, test, type Locator, type Page } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { enlargeText } from './app-audit-client-fixture';
import { openVisitsSignIn } from './client-tabs';
import { mockMarketSalon, openSalonProductFromMarket, recentMarketSalons } from './market-fixture';
import { serveApp } from './mobile-app';
import { windowControls } from './waitlist-window-controls';

test.use({ isMobile: true, locale: 'pl-PL' });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => {
  app?.server.close();
});

function reply(page: Page, path: string, json: unknown) {
  return page.route('**/v1/' + path, (route) => route.fulfill({ json }));
}

async function visible(field: Locator, action: Locator) {
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport({ ratio: 1 });
  await expect(action).toBeInViewport({ ratio: 1 });
}

const salon = { slug: 'studio', name: 'Studio' };
const email = 'anna@example.com';
for (const width of [320, 390]) {
  test.describe(width + 'px at 130%', () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await reply(page, '**', { items: [] });
      await mockMarketSalon(page, salon);
    });
    // Resize after focus, without Playwright scrolling either control into view.
    async function keyboard(field: Locator) {
      await enlargeText(field, width);
      await expect(field).not.toBeFocused();
      await field.click();
      await field.page().setViewportSize({ width, height: 400 });
    }

    test('email error and code confirmation', async ({ page }) => {
      await reply(page, 'client/auth/code', { sent: true });
      await page.goto(app.url);
      await openVisitsSignIn(page);
      const address = page.getByRole('textbox', { name: t.signIn.email });
      const send = page.getByRole('button', { name: t.signIn.sendCode, exact: true });
      await keyboard(address);
      await address.fill('anna');
      await visible(address, send);
      await send.click();
      await visible(address, send);
      await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 });
      await address.fill(email);
      await send.click();
      const code = page.getByRole('textbox', { name: t.signIn.code });
      await visible(code, page.getByRole('button', { name: t.signIn.confirm, exact: true }));
    });

    test('waitlist name, hours and date action', async ({ page }) => {
      const service = '00000000-0000-4000-8000-000000000001';
      const staff = '00000000-0000-4000-8000-000000000002';
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'e2e-client'));
      await reply(page, 'client/me', { email, locale: 'pl' });
      await reply(page, 'public/locations/studio', {
        ...salon,
        addressLine: 'Polna 2',
        city: 'Warszawa',
        timezone: 'Europe/Warsaw',
        currency: 'PLN',
        categories: [],
        services: [
          {
            id: service,
            name: 'Strzyżenie',
            durationMinutes: 30,
            priceGrosze: 7000,
            priceFromGrosze: 7000,
            priceToGrosze: 7000,
          },
        ],
        staff: [
          {
            id: staff,
            displayName: 'Ola',
            serviceIds: [service],
            languages: [],
            specialties: [],
            prices: [],
          },
        ],
      });
      await reply(page, 'public/locations/studio/availability?*', { slots: [] });
      await page.goto(app.url + '/pl/b/studio?service=' + service + '&staff=' + staff);
      await page.getByRole('button', { name: t.waitlist.open }).click();
      const panel = page.getByRole('region', { name: t.waitlist.title });
      const name = panel.getByRole('textbox', { name: t.book.name });
      await expect(name).not.toBeFocused();
      const hours = windowControls(panel);
      await hours.toggle.check();
      await hours.pick('from', '10:00');
      await hours.pick('to', '12:30');
      const day = panel
        .getByRole('button', { name: new RegExp('^' + t.waitlist.wait + ':') })
        .first();
      await keyboard(name);
      await visible(name, day);
      await day.click();
      await visible(name, day);
      await expect(panel.getByRole('alert')).toBeInViewport({ ratio: 1 });
    });

    test('delivery phone error and street with total and send button', async ({ page }) => {
      await recentMarketSalons(page, salon);
      await reply(page, 'public/locations/studio/products', {
        currency: 'PLN',
        fulfillment: ['shipping'],
        shippingPriceGrosze: 1500,
        products: [{ id: 'serum', name: 'Serum TD', available: true, priceGrosze: 4500 }],
      });
      await page.goto(app.url);
      await page.getByRole('button', { name: /^Kosmetyki z salonów, Odbiór w salonie$/ }).click();
      await page.getByRole('button', { name: /^Serum TD,/ }).click();
      await openSalonProductFromMarket(page, salon.name, 'Sklep', /^Serum TD,/);
      await page.getByRole('button', { name: /Dostawa kurierem/ }).click();
      const field = (name: string) => page.getByRole('textbox', { name, exact: true });
      const send = page.getByRole('button', { name: t.signIn.sendCode, exact: true });
      await keyboard(field(t.book.name));
      await field(t.book.name).fill('Anna');
      await visible(field(t.book.name), send);
      await send.click();
      await visible(field(t.book.phone), send);
      await expect(page.getByRole('alert').filter({ hasText: t.book.badPhone })).toBeInViewport({
        ratio: 1,
      });
      await field(t.shipping.street).focus();
      await visible(field(t.shipping.street), send);
      await expect(page.getByText('Razem z dostawą 60 zł')).toBeInViewport({ ratio: 1 });
    });
  });
}
