import { expect, test } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

test.use({ isMobile: true, locale: 'pl-PL' });
test('address errors stay next to the correct fields at 320px and 200% text', async ({ page }) => {
  const width = 320;
  const app = await serveApp('mobile-client');
  try {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ec'));
    const salon = '**/v1/public/locations/ec';
    const person = {
      id: 'ec',
      locale: 'pl',
      email: 'ec@example.test',
      name: 'Anna',
      phone: '600100200',
    };
    const reply = (path: string, json: unknown) => page.route(path, (r) => r.fulfill({ json }));
    await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
    await reply('**/v1/client/me', person);
    await reply('**/v1/client/me/contact', person);
    await reply(salon, {
      name: 'Studio EC',
      slug: 'ec',
      addressLine: 'Polna 2',
      city: 'Warszawa',
      currency: 'PLN',
      timezone: 'Europe/Warsaw',
      categories: [],
      languages: [],
      photos: [],
      todayHours: { date: '2026-12-23', intervals: [] },
      openingHours: [],
      services: [],
      staff: [],
    });
    await reply(salon + '/products', {
      currency: 'PLN',
      fulfillment: ['pickup_at_salon', 'shipping'],
      shippingPriceGrosze: 1500,
      products: [{ id: 'sku', name: 'Serum EC', priceGrosze: 4500, available: true }],
    });
    await reply('**/v1/client/shop/orders', { orders: [{ street: 'Polna 2', postalCode: 12345 }] });
    let requests = 0;
    await page.route('**/v1/client/locations/ec/shop/orders', (route) => {
      requests++;
      return route.fulfill({
        status: 400,
        json: {
          error: { code: 'VALIDATION_ERROR', details: [{ path: 'city' }, { path: 'street' }] },
        },
      });
    });
    await page.goto(app.url + '/pl/b/ec');
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: typeof name === 'string' });
    await button(t.shop.title).click();
    await button(/^Serum EC/).click();
    await button(/Dostawa kurierem/).click();
    const field = (name: string) => page.getByRole('textbox', { name, exact: true });
    const street = field(t.shipping.street);
    const postal = field(t.shipping.postalCode);
    const city = field(t.shipping.city);
    await expect(street).toHaveValue('Polna 2');
    const size = () => street.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const original = await size();
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
      for (const sheet of document.styleSheets)
        for (const rule of sheet.cssRules) {
          if (!(rule instanceof CSSStyleRule)) continue;
          for (const property of ['font-size', 'line-height']) {
            const value = rule.style.getPropertyValue(property);
            if (value.endsWith('px'))
              rule.style.setProperty(property, parseFloat(value) * 2 + 'px');
          }
        }
    });
    expect(await size()).toBeCloseTo(original * 2);
    const submit = button(t.shipping.submit);
    await submit.click();
    await expect(postal).toBeFocused();
    await expect(postal).toHaveAccessibleDescription('! ' + t.shipping.postalCode);
    await expect(city).toHaveAccessibleDescription('! ' + t.shipping.invalid);
    expect(requests).toBe(0);
    await postal.fill('00-001');
    await city.fill('Warszawa');
    await submit.click();
    await expect(street).toBeFocused();
    for (const input of [street, city]) {
      await expect(input).toHaveAccessibleDescription('! ' + t.shipping.invalid);
      await expectFits(input);
    }
    await street.fill('Polna 3');
    await expect(street).toHaveAccessibleDescription('');
    await expect(city).toHaveAccessibleDescription('! ' + t.shipping.invalid);
    expect(requests).toBe(1);
  } finally {
    app.server.close();
  }
});
