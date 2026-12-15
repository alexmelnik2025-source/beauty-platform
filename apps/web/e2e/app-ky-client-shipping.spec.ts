import { openSalonProductFromMarket, recentMarketSalons } from './market-fixture';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { expect, test, type Locator } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ locale: 'pl-PL', isMobile: true });

async function expectTarget(control: Locator, width: number) {
  const box = await control.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
  expect(
    await control.evaluate((el) =>
      [el, ...el.querySelectorAll('*')].every(
        (node) =>
          node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1,
      ),
    ),
  ).toBe(true);
}

for (const width of [320, 1280]) {
  for (const entry of ['shop', 'salon']) {
    test(`Polish courier checkout via ${entry} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const salon = {
        slug: 'studio-ky',
        name: 'Studio KY',
        addressLine: 'Polna 1',
        city: 'Warszawa',
      };
      const base = '**/v1/public/locations/' + salon.slug;
      const terms = {
        currency: 'PLN',
        fulfillment: ['pickup_at_salon', 'shipping'],
        shippingPriceGrosze: 1500,
      };
      const product = { id: 'serum', name: 'Serum KY', available: true, priceGrosze: 4500 };
      const reply = (path: string, json: unknown) =>
        page.route(path, (route) => route.fulfill({ json }));
      await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
      await reply('**/v1/public/locations?*', {
        items: [],
        total: 0,
        page: 1,
        pageCount: 1,
        specialtyCounts: {},
        languageCounts: {},
      });
      await reply(base, {
        ...salon,
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        categories: [],
        languages: [],
        photos: [],
        todayHours: { date: '2026-12-04', intervals: [] },
        openingHours: [],
        services: [],
        staff: [],
      });
      await reply(base + '/products', { ...terms, products: [product] });
      await recentMarketSalons(page, salon);
      await page.goto(app.url + (entry === 'shop' ? '' : '/pl/b/' + salon.slug));
      const button = (name: string | RegExp) =>
        page.getByRole('button', { name, exact: typeof name === 'string' });
      await button(
        entry === 'shop' ? homeWords('pl').cosmetics + ', ' + pl.shipping.pickup : pl.shop.title,
      ).click();
      await button(/^Serum KY/).click();
      if (entry === 'shop')
        await openSalonProductFromMarket(page, salon.name, pl.shop.title, /^Serum KY/);
      const courier = button(/Dostawa kurierem/);
      await expect(courier).toBeVisible();
      const courierText = courier.getByText(/Dostawa kurierem/);
      const fontSize = () =>
        courierText.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const originalSize = await fontSize();
      await page.evaluate(() => {
        for (const sheet of document.styleSheets)
          for (const rule of sheet.cssRules) {
            if (!(rule instanceof CSSStyleRule)) continue;
            for (const prop of ['font-size', 'line-height']) {
              const size = rule.style.getPropertyValue(prop);
              if (size.endsWith('px')) rule.style.setProperty(prop, parseFloat(size) * 1.3 + 'px');
            }
          }
      });
      expect(await fontSize()).toBeCloseTo(originalSize * 1.3, 1);
      await expectTarget(button(pl.shipping.pickup), width);
      await expectTarget(courier, width);
      await courier.click();
      const field = (name: string) => page.getByRole('textbox', { name, exact: true });
      const send = button(pl.signIn.sendCode);
      await expectTarget(send, width);
      await expectTarget(button(pl.salon.back), width);
      await field(pl.book.name).fill('Anna Nowak');
      await send.click();
      await expect(field(pl.book.phone)).toBeFocused();
      for (const label of [
        pl.book.phone,
        pl.book.email,
        pl.shipping.street,
        pl.shipping.postalCode,
        pl.shipping.city,
      ]) {
        await expect(field(label)).toHaveAccessibleDescription(/^! /);
      }
      const values = [
        [pl.book.phone, '600100200'],
        [pl.book.email, 'anna@example.com'],
        [pl.shipping.street, 'Polna 2'],
        [pl.shipping.postalCode, '00-001'],
        [pl.shipping.city, 'Warszawa'],
      ] as const;
      for (const [label, value] of values) await field(label).fill(value);
      await reply(base + '/shop/orders/code', {});
      await send.click();
      await expectTarget(button(pl.signIn.resend), width);
      await field(pl.signIn.code).fill('000001');
      const submit = button(pl.shipping.submit);
      await expectTarget(submit, width);
      const keys: string[] = [];
      await page.route(base + '/shop/orders', async (route) => {
        keys.push(route.request().headers()['idempotency-key']!);
        if (keys.length === 1)
          return route.fulfill({
            status: 400,
            json: { error: { code: 'VALIDATION_ERROR', details: [{ path: 'postalCode' }] } },
          });
        if (keys.length === 2) return route.abort('failed');
        return route.fulfill({ json: { id: 'order', currency: 'PLN', totalGrosze: 6000 } });
      });
      await submit.click();
      await expect(field(pl.shipping.postalCode)).toBeFocused();
      await expect(field(pl.shipping.postalCode)).toHaveAccessibleDescription(/^! /);
      await field(pl.shipping.postalCode).fill('00-002');
      await submit.evaluate((el: HTMLElement) => {
        el.click();
        el.click();
      });
      const retry = button(pl.retry);
      await expectTarget(retry, width);
      expect(keys).toHaveLength(2);
      for (const [label, value] of values)
        await expect(field(label)).toHaveValue(label === pl.shipping.postalCode ? '00-002' : value);
      await expect(field(pl.signIn.code)).toHaveValue('000001');
      await retry.click();
      await expect(page.getByRole('heading', { name: pl.shipping.done })).toBeVisible();
      expect(keys).toHaveLength(3);
      expect(keys[1]).toBeTruthy();
      expect(keys[2]).toBe(keys[1]);
    });
  }
}
