import { basketParts } from '../../mobile-client/src/locales/basketParts';
import { expect, test } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import { cartTime, recentMarketSalons, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';
import { pl } from '../../mobile-client/src/locales/pl';

const words = basketParts.pl;
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test.describe('CART1 at ' + width + 'px', () => {
    test.use({ viewport: { width, height: 750 }, locale: 'pl-PL', isMobile: true, hasTouch: true });
    for (const courier of [true, false]) {
      test((courier ? 'courier' : 'pickup only') + ' without a visit at 130%', async ({ page }) => {
        const warnings: string[] = [];
        page.on('console', (message) => {
          if (/Text strings must be rendered|Unexpected text node/i.test(message.text()))
            warnings.push(message.text());
        });
        page.on('pageerror', (err) => warnings.push(err.message));
        const salon = { slug: 'store', name: 'Studio' };
        const products = Array.from({ length: 8 }, (_, i) => ({
          id: 'sku' + i,
          name: 'Serum ' + i,
          brand: 'Gestalt',
          category: 'hair_care',
          available: true,
          priceGrosze: 3500,
        }));
        const pickupAt = '2027-01-12T09:15:00.000Z';
        const writes: unknown[] = [];
        await recentMarketSalons(page, salon);
        await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'cart1'));
        await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
        await page.route('**/v1/client/me', (r) =>
          r.fulfill({ json: { email: 'test@example.test', locale: 'pl' } }),
        );
        await page.route('**/v1/client/me/contact', (r) =>
          r.fulfill({
            json: { email: 'test@example.test', phone: '+48600100200', name: 'Jan Nowak' },
          }),
        );
        await page.route('**/v1/client/shop/orders', (r) => r.fulfill({ json: { orders: [] } }));
        await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
        await page.route('**/v1/client/appointments?*', (r) => r.fulfill({ json: { items: [] } }));
        const location = '**/v1/public/locations/store';
        await page.route(location, (r) =>
          r.fulfill({ json: { ...salon, addressLine: 'Prosta 1', city: 'Warszawa' } }),
        );
        await page.route(location + '/products', (r) =>
          r.fulfill({
            json: {
              ...salonStock(products),
              ...(courier && {
                fulfillment: ['pickup_at_salon', 'shipping'],
                shippingPriceGrosze: 1500,
                freeShippingFromGrosze: 10500,
                shippingNote: 'DPD · 1–2 dni',
              }),
            },
          }),
        );
        await page.route(location + '/shop/pickups', (r) =>
          r.fulfill({
            json: {
              timezone: 'Europe/Warsaw',
              days: [{ date: '2027-01-12', slots: [{ time: '10:15', pickupAt }] }],
            },
          }),
        );
        await page.route('**/v1/client/locations/store/shop/*', (r) => {
          const req = r.request();
          expect(req.method()).toBe('POST');
          expect(req.url()).toMatch(courier ? /\/shop\/orders$/ : /\/shop\/pickups$/);
          expect(req.headers()['idempotency-key']).toBeTruthy();
          const body = req.postDataJSON();
          writes.push(body);
          return r.fulfill({
            status: 201,
            json: {
              ...body,
              id: '1234abcd',
              currency: 'PLN',
              totalGrosze: 10500,
              pickupTimezone: 'Europe/Warsaw',
              items: body.items.map((row: { productId: string }) => ({
                ...row,
                name: products.find((p) => p.id === row.productId)!.name,
              })),
            },
          });
        });
        await page.goto(app.url);
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await page.getByRole('tab', { name: 'Market', exact: true }).click();
        await enlargeText(page.getByRole('heading', { name: 'Market', exact: true }), width);
        await expect(page.getByRole('heading', { name: pl.shop.more })).toHaveCount(0);
        await button(pl.shop.all).click();
        const search = page.getByLabel(pl.shop.search, { exact: true });
        await search.fill('Serum');
        for (const n of [0, 1]) await button('Dodaj do koszyka: Serum ' + n + ', Studio').click();
        const open = button('Koszyk, 2');
        await open.scrollIntoViewIfNeeded();
        const y = (await open.boundingBox())!.y;
        const sheet = page.getByRole('dialog');
        const close = button('Zamknij koszyk');
        for (const how of ['close', 'swipe', 'back']) {
          await open.click();
          await expect(sheet).toBeVisible();
          const title = sheet.getByRole('heading', { name: 'Koszyk', exact: true });
          await expect(title).toBeVisible();
          if (how === 'close') await close.click();
          else if (how === 'back') await page.goBack();
          else {
            const touch = await page.context().newCDPSession(page);
            const box = (await title.boundingBox())!;
            const x = box.x + 10,
              top = box.y + 10;
            await touch.send('Input.dispatchTouchEvent', {
              type: 'touchStart',
              touchPoints: [{ x, y: top }],
            });
            for (let step = 1; step <= 6; step++)
              await touch.send('Input.dispatchTouchEvent', {
                type: 'touchMove',
                touchPoints: [{ x, y: top + step * 17 }],
              });
            await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          }
          await expect(sheet).toHaveCount(0);
          await expect(search).toHaveValue('Serum');
          expect((await open.boundingBox())!.y).toBeCloseTo(y, 0);
        }
        await open.click();
        await expect(sheet.getByRole('heading', { name: 'Studio', exact: true })).toBeVisible();
        await expect(
          sheet.getByText(/Zapisz się|wizytę|potrzebna jest wizyta|wymaga rezerwacji/),
        ).toHaveCount(0);
        await expect(sheet.getByText('Prosta 1, Warszawa')).toBeVisible();
        const total = sheet.getByText(/^Do zapłaty (w salonie|przy odbiorze)$/).locator('..');
        await expect(total).toContainText('70 zł');
        if (courier) {
          await button('Kurier').click();
          await expect(total).toContainText('85 zł');
          await expect(sheet.getByText('Dostawa · od 105 zł bezpłatnie')).toBeVisible();
          await expect(button(words.addAddress)).toBeDisabled();
          await expect(sheet.getByText('DPD · 1–2 dni')).toBeVisible();
          await button('Odbiór w punkcie').click();
          await expect(total).toContainText('70 zł');
        } else {
          await expect(button('Kurier')).toHaveCount(0);
          await expect(button('Odbiór w punkcie')).toHaveCount(0);
          await expect(sheet.getByText('Odbiór w punkcie')).toHaveCount(0);
        }
        const add = button('Zwiększ ilość: Serum 0, Gestalt, Studio');
        await add.click();
        await button('Zmniejsz ilość: Serum 0, Gestalt, Studio').click();
        await add.click();
        if (courier) {
          await button('Kurier').click();
          await expect(
            sheet.getByRole('textbox', { name: pl.book.phone, exact: true }),
          ).toHaveValue('+48 600 100 200');
          await sheet.getByLabel(pl.shipping.street, { exact: true }).fill('Polna 2');
          await sheet.getByLabel(pl.shipping.postalCode, { exact: true }).fill('00-001');
          await sheet.getByLabel(pl.shipping.city, { exact: true }).fill('Warszawa');
        } else {
          await expect(button(words.chooseTime)).toBeDisabled();
          await cartTime(page).click();
          await page.getByRole('button', { name: /12 sty/ }).click();
          await button('10:15').click();
          await expect(cartTime(page)).toContainText('10:15');
        }
        await expect(total).toContainText('105 zł');
        const submit = button(words.order);
        await expect(submit).toBeEnabled();
        // The button never leaves the screen, however long the basket is.
        await expect(submit).toBeInViewport({ ratio: 1 });
        expect(
          await sheet.evaluate((el) =>
            [...el.querySelectorAll('[role=button]')].every(
              (b) =>
                b.getBoundingClientRect().right <= innerWidth + 1 &&
                b.scrollWidth <= b.clientWidth + 1,
            ),
          ),
        ).toBe(true);
        await submit.click();
        await expect(sheet.getByRole('status')).toContainText(
          courier ? pl.shipping.done : '10:15 (±15 min)',
        );
        expect(writes).toEqual([
          {
            locale: 'pl',
            items: [
              { productId: 'sku0', quantity: 2, ...(courier && { expectedPriceGrosze: 3500 }) },
              { productId: 'sku1', quantity: 1, ...(courier && { expectedPriceGrosze: 3500 }) },
            ],
            ...(courier
              ? {
                  expectedShippingGrosze: 0,
                  name: 'Jan Nowak',
                  phone: '+48600100200',
                  street: 'Polna 2',
                  postalCode: '00-001',
                  city: 'Warszawa',
                  country: 'PL',
                }
              : { pickupAt }),
          },
        ]);
        await close.click();
        await expect(button('Koszyk')).toBeVisible();
        expect(warnings).toEqual([]);
      });
    }
  });
}
