import { basketParts } from '../../mobile-client/src/locales/basketParts';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { cartText, marketText } from '../../mobile-client/src/shop';
import { marketWords } from '../../mobile-client/src/screens/marketWords';
import { orderWords } from '../../mobile-client/src/screens/orderWords';
import { pickupWords } from '../../mobile-client/src/screens/pickupWords';
import { enlargeText } from './app-audit-client-fixture';
import { cartTime, recentMarketSalons, cartSlot, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
const salon = { slug: 'studio', name: 'Studio CJ' };
const product = {
  id: 'sku',
  name: 'Serum',
  priceGrosze: 3500,
  available: true,
  category: 'hair_care',
};
const base = '**/v1/public/locations/studio';
const next = { time: '11:15', pickupAt: '2027-01-12T10:15:00.000Z' };
const ticket = {
  id: 'abcd1234',
  salonSlug: salon.slug,
  salonName: salon.name,
  status: 'new',
  pickupAt: cartSlot.pickupAt,
  pickupTimezone: 'Europe/Warsaw',
  items: [{ name: product.name, quantity: 1, unitPriceGrosze: 3500 }],
  currency: 'PLN',
  totalGrosze: 3500,
};
const schedule = (slots: (typeof cartSlot)[]) => ({
  timezone: 'Europe/Warsaw',
  days: [{ date: '2027-01-12', slots }],
});

async function tap(control: Locator) {
  await expect(control).toBeVisible();
  await expect(control).toHaveAccessibleName(/\S/);
  await control.scrollIntoViewIfNeeded();
  const box = (await control.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(control.page().viewportSize()!.width + 1);
  await control.click();
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(locale + ' ' + width + 'px at 130%', () => {
      test.use({ locale, viewport: { width, height: 740 }, isMobile: true, hasTouch: true });
      const t = DICTIONARIES[locale],
        cart = cartText[locale],
        market = marketText[locale],
        pickup = pickupWords[locale],
        words = basketParts[locale],
        w = orderWords[locale];
      const orders = visitCopy[locale].ordersTab;
      async function open(page: Page) {
        await recentMarketSalons(page, salon);
        await page.goto(app.url);
        await page.getByRole('tab', { name: t.navigation.market, exact: true }).click();
        await enlargeText(page.getByRole('heading', { name: market.title, exact: true }), width);
        return (name: string | RegExp) =>
          page.getByRole('button', { name, exact: typeof name === 'string' });
      }
      test.beforeEach(async ({ page }) => {
        await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
        await page.route(base, (r) =>
          r.fulfill({ json: { ...salon, addressLine: 'Polna 2', city: 'Warszawa' } }),
        );
        await page.route(base + '/products', (r) =>
          r.fulfill({
            json: {
              ...salonStock([product]),
              fulfillment: ['pickup_at_salon', 'shipping'],
              shippingPriceGrosze: 1500,
            },
          }),
        );
        await page.route(base + '/shop/orders/code', (r) => r.fulfill({ json: {} }));
      });
      for (const courier of [false, true]) {
        test(
          (courier ? 'delivery' : 'pickup') + ' rejects bad code and retries a lost response once',
          async ({ page }) => {
            let expired = false;
            await page.route(base + '/shop/pickups', (r) => {
              if (r.request().method() === 'GET')
                return r.fulfill({ json: schedule(expired ? [next] : [cartSlot]) });
              return r.fallback();
            });
            const keys: string[] = [];
            const created = new Set<string>();
            await page.route(base + '/shop/' + (courier ? 'orders' : 'pickups'), (r) => {
              const req = r.request();
              if (req.method() === 'GET') return r.fallback();
              const key = req.headers()['idempotency-key']!;
              expect(key).toBeTruthy();
              keys.push(key);
              const body = req.postDataJSON();
              if (body.code === '111111')
                return r.fulfill({ status: 400, json: { error: { code: 'INVALID_CODE' } } });
              expect(body.code).toBe('222222');
              if (!courier && !expired) {
                expired = true;
                return r.fulfill({ status: 409, json: { error: { code: 'INVALID_PICKUP_TIME' } } });
              }
              if (!courier) expect(body.pickupAt).toBe(next.pickupAt);
              created.add(key);
              if (keys.length === (courier ? 2 : 3)) return r.abort('connectionreset');
              return r.fulfill({
                json: { ...ticket, pickupAt: body.pickupAt, ...body, items: ticket.items },
              });
            });
            const button = await open(page);
            await tap(button(market.add + ': Serum, Studio CJ'));
            await tap(button(market.cart + ', 1'));
            const sheet = page.getByRole('dialog');
            const fill = (name: string, value: string) =>
              sheet.getByRole('textbox', { name, exact: true }).fill(value);
            if (courier) {
              await tap(button(marketWords[locale].courier));
              // The whole form is open, and the button says what is missing.
              await expect(button(words.addAddress)).toBeDisabled();
              await fill(t.book.name, 'Jan Nowak');
              await fill(t.book.email, 'jan@example.test');
              await fill(t.shipping.street, 'Polna 1');
              await fill(t.shipping.city, 'Warszawa');
              await fill(t.shipping.postalCode, '00-001');
              await expect(button(words.addDetails)).toBeDisabled();
              await fill(t.book.phone, '+48600100200');
            } else {
              await tap(cartTime(page, locale));
              await tap(button(/12/));
              await tap(button(cartSlot.time));
              await fill(t.signIn.email, 'jan@example.test');
            }
            await tap(button(t.signIn.sendCode));
            const submit = button(words.order);
            await fill(t.signIn.code, '111111');
            await tap(submit);
            await expect(sheet.getByRole('alert')).toContainText(t.signIn.badCode);
            await expect(sheet.getByRole('textbox', { name: t.signIn.code })).toHaveAttribute(
              'aria-invalid',
              'true',
            );
            await expect(submit).toBeDisabled();
            await fill(t.signIn.code, '222222');
            await tap(submit);
            if (!courier) {
              await expect(sheet.getByRole('alert')).toContainText(pickup.expired);
              await expect(button(words.chooseTime)).toBeDisabled();
              await tap(button(/12/));
              await tap(button(next.time));
              await expect(sheet.getByRole('textbox', { name: t.signIn.code })).toHaveValue(
                '222222',
              );
              await tap(submit);
            }
            await expect(sheet.getByRole('alert')).toContainText(t.error.network);
            await tap(courier ? button(t.retry) : submit);
            await expect(sheet.getByRole('status')).toContainText(
              courier ? t.shipping.done : next.time,
            );
            expect(keys).toHaveLength(courier ? 3 : 4);
            expect(new Set(keys.slice(0, -1)).size).toBe(keys.length - 1);
            expect(created.size).toBe(1);
          },
        );
      }
      async function signIn(page: Page) {
        await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'cj'));
        await page.route('**/v1/client/me', (r) =>
          r.fulfill({ json: { email: 'jan@example.test', locale } }),
        );
        await page.route('**/v1/client/me/contact', (r) =>
          r.fulfill({
            json: { email: 'jan@example.test', name: 'Jan Nowak', phone: '+48600100200' },
          }),
        );
        for (const path of ['favorites', 'appointments?*'])
          await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: { items: [] } }));
      }
      test('empty orders, failed time change and cancellation keep the ticket', async ({
        page,
      }) => {
        await signIn(page);
        let current = { ...ticket };
        let empty = true;
        let offline = true;
        await page.route('**/v1/client/shop/orders', (r) =>
          offline ? r.abort('failed') : r.fulfill({ json: { orders: empty ? [] : [current] } }),
        );
        await page.route(base + '/shop/pickups', (r) => r.fulfill({ json: schedule([next]) }));
        const edits: unknown[] = [];
        await page.route('**/v1/client/shop/pickups/' + ticket.id, (r) => {
          const edit = r.request().postDataJSON();
          edits.push(edit);
          if (edits.length % 2) return r.abort('connectionreset');
          current = { ...current, ...edit };
          return r.fulfill({ json: current });
        });
        const button = await open(page);
        // A failed read keeps the way to the orders and to its retry.
        const entry = button(orders + ' (0)');
        await expect(entry).toBeVisible();
        offline = false;
        await tap(entry);
        await expect(page.getByText(w.empty)).toBeVisible();
        empty = false;
        await tap(button(t.visits.refresh));
        await tap(button(/^Studio CJ, /));
        await expect(page.getByLabel(w.show + ' ABCD1234')).toBeVisible();
        await tap(button(w.change));
        await tap(button(/12/));
        await tap(button(next.time));
        await tap(button(w.save));
        await expect(page.getByRole('alert')).toContainText(t.error.network);
        await expect(button(cart.when)).toContainText(next.time);
        await tap(button(w.save));
        await expect(page.getByText(/11:15/)).toBeVisible();
        await tap(button(w.cancel));
        await tap(button(w.confirm));
        await expect(page.getByRole('alert').filter({ hasText: t.error.network })).toBeVisible();
        await expect(page.getByLabel(w.show + ' ABCD1234')).toBeVisible();
        await tap(button(w.confirm));
        await expect(page.getByText(t.shipping.cancelled, { exact: true })).toBeVisible();
        await expect(button(w.change)).toHaveCount(0);
        await expect(page.getByLabel(w.show + ' ABCD1234')).toHaveCount(0);
        expect(edits).toEqual([
          { pickupAt: next.pickupAt },
          { pickupAt: next.pickupAt },
          { status: 'cancelled' },
          { status: 'cancelled' },
        ]);
      });
      if (locale === 'pl')
        test('empty schedule, edited delivery retry and sold out item', async ({ page }) => {
          await signIn(page);
          await page.route('**/v1/client/shop/orders', (r) => r.fulfill({ json: { orders: [] } }));
          let available = false;
          await page.route(base + '/shop/pickups', (r) =>
            r.fulfill({ json: schedule(available ? [cartSlot] : []) }),
          );
          const quantities: number[] = [];
          const keys: string[] = [];
          await page.route('**/v1/client/locations/studio/shop/orders', (r) => {
            quantities.push(r.request().postDataJSON().items[0].quantity);
            keys.push(r.request().headers()['idempotency-key']!);
            return quantities.length === 1
              ? r.fulfill({ status: 503, json: {} })
              : r.fulfill({ status: 409, json: { error: { code: 'OUT_OF_STOCK' } } });
          });
          const button = await open(page);
          await tap(button(market.add + ': Serum, Studio CJ'));
          await tap(button(market.cart + ', 1'));
          const sheet = page.getByRole('dialog');
          await tap(cartTime(page));
          await expect(sheet.getByText(pickup.empty)).toBeVisible();
          available = true;
          await tap(button(t.retry));
          await tap(button(/12/));
          await tap(button(cartSlot.time));
          await tap(button(marketWords[locale].courier));
          await sheet.getByLabel(t.shipping.street, { exact: true }).fill('Polna 2');
          const postal = sheet.getByLabel(t.shipping.postalCode, { exact: true });
          await postal.fill('00001');
          await sheet.getByLabel(t.shipping.city, { exact: true }).fill('Warszawa');
          await tap(button(words.order));
          await expect(postal).toHaveAttribute('aria-invalid', 'true');
          await expect(postal).toBeFocused();
          expect(quantities).toEqual([]);
          await postal.fill('00-001');
          await tap(button(cart.increase + ': Serum, Studio CJ'));
          await tap(button(words.order));
          await expect(sheet.getByRole('alert')).toContainText(t.error.network);
          await tap(button(cart.decrease + ': Serum, Studio CJ'));
          await tap(button(t.retry));
          await expect(sheet.getByRole('alert')).toContainText(t.shop.soldOut);
          await expect(sheet.getByRole('status')).toContainText(market.empty);
          expect(quantities).toEqual([2, 1]);
          expect(new Set(keys).size).toBe(2);
        });
    });
  }
}
