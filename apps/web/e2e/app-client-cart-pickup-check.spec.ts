import { basketParts } from '../../mobile-client/src/locales/basketParts';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { cartText, marketText } from '../../mobile-client/src/shop';
import { enlargeText } from './app-audit-client-fixture';
import { openClientTab } from './client-tabs';
import {
  cartTime,
  recentMarketSalons,
  salonStock,
  cartSlot,
  chooseCartSlot,
  mockCartSchedule,
} from './market-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const salon = {
  slug: 'studio',
  name: 'Studio Magnolia',
  addressLine: 'Prosta 5',
  city: 'Warszawa',
};
const products = ['Maska regenerująca', 'Odżywka do włosów', 'Szampon'].map((name, i) => ({
  id: 'product-' + i,
  name,
  priceGrosze: (i + 1) * 1500,
  category: 'hair_care',
  available: true,
}));

async function mockShop(page: Page, locale: string) {
  await recentMarketSalons(page, salon);
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'cart-check'));
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ json: { email: 'cart@example.test', locale } }),
  );
  await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/public/locations/studio/products', (r) =>
    r.fulfill({ json: salonStock(products) }),
  );
  await page.route('**/v1/client/appointments?scope=upcoming', (r) =>
    r.fulfill({ json: { items: [] } }),
  );
  await page.route('**/v1/client/appointments?scope=past', (r) =>
    r.fulfill({
      json: {
        items: [
          {
            id: 'previous',
            salon,
            status: 'completed',
            timezone: 'Europe/Warsaw',
            start: '2020-12-10T09:00:00Z',
            date: '2020-12-10',
            time: '10:00',
            service: { name: 'Cięcie', priceGrosze: 10000, durationMinutes: 30 },
            staff: { displayName: 'Ola' },
            currency: 'PLN',
          },
        ],
      },
    }),
  );
  await page.route('**/v1/client/appointments/previous/products/used', (r) =>
    r.fulfill({ json: { products } }),
  );
}

// Scroll as a customer can, then measure the rendered text and its position above the tabs.
async function readable(locator: Locator) {
  await locator.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await expect(locator).toBeInViewport({ ratio: 0.99 });
  const box = (await locator.boundingBox())!;
  // The open basket covers the tabs, and its button is pinned to the bottom of the screen.
  const page = locator.page();
  const bottom = (await page.getByRole('dialog').count())
    ? page.viewportSize()!.height
    : (await page.getByRole('tablist').boundingBox())!.y;
  expect(box.y + box.height).toBeLessThanOrEqual(bottom + 1);
  const clipped = await locator.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const range = document.createRange();
    const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const node = nodes.currentNode;
      for (const word of (node.textContent ?? '').matchAll(/\S+/g)) {
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        for (const rect of range.getClientRects()) {
          if (
            rect.left < box.left - 1 ||
            rect.right > box.right + 1 ||
            rect.top < box.top - 1 ||
            rect.bottom > box.bottom + 1
          ) {
            return { word: word[0], rect: rect.toJSON(), box: box.toJSON() };
          }
        }
      }
    }
    return null;
  });
  expect(clipped).toBeNull();
}

async function usable(button: Locator) {
  await readable(button);
  const box = (await button.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
}

async function noDelivery(page: Page) {
  await expect(
    page.getByText(/dostaw|kurier|wysyłk|достав|курьер/i).filter({ visible: true }),
  ).toHaveCount(0);
}

for (const locale of ['pl', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(locale + ' at ' + width + 'px', () => {
      test.use({ locale, viewport: { width, height: 640 }, isMobile: true });
      for (const count of [1, 3]) {
        test(count + ' items, pickup without an upcoming visit at 130%', async ({ page }) => {
          const t = DICTIONARIES[locale];
          const market = marketText[locale];
          const cart = cartText[locale];
          const words = basketParts[locale];
          await mockShop(page, locale);
          const ordered: string[] = [];
          let failOnce = count === 3;
          await mockCartSchedule(page, salon.slug);
          const keys: string[] = [];
          await page.route('**/v1/client/locations/studio/shop/pickups', (r) => {
            expect(r.request().method()).toBe('POST');
            const key = r.request().headers()['idempotency-key']!;
            expect(key).toBeTruthy();
            keys.push(key);
            expect(r.request().postDataJSON()).toEqual({
              pickupAt: cartSlot.pickupAt,
              locale,
              items: products.slice(0, count).map((p) => ({ productId: p.id, quantity: 1 })),
            });
            if (failOnce) {
              failOnce = false;
              return r.fulfill({ status: 500, json: {} });
            }
            for (const item of r.request().postDataJSON().items) ordered.push(item.productId);
            return r.fulfill({
              json: {
                id: 'cart-order',
                pickupAt: cartSlot.pickupAt,
                pickupTimezone: 'Europe/Warsaw',
                currency: 'PLN',
                totalGrosze: count === 1 ? 1500 : 9000,
                items: products.slice(0, count).map((p) => ({ ...p, quantity: 1 })),
              },
            });
          });
          await page.goto(app.url);
          await openClientTab(page, 'market');
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          const sheet = page.getByRole('dialog');
          const text = (value: string) => sheet.getByText(value, { exact: true });
          await enlargeText(page.getByRole('heading', { name: market.title, exact: true }), width);
          const items = products.slice(0, count);
          for (const item of items)
            await button(market.add + ': ' + item.name + ', ' + salon.name).click();
          await button(market.cart + ', ' + count).click();
          const total = text(words.atSalon).locator('..');
          await expect(total).toContainText(count === 1 ? '15 zł' : '90 zł');
          await readable(total);
          for (const item of items) {
            await readable(text(item.name));
            await usable(button(market.remove + ': ' + item.name + ', ' + salon.name));
          }
          await noDelivery(page);
          // With a single way to receive the order there is nothing to choose.
          await expect(text(cart.pickup)).toHaveCount(0);
          await usable(cartTime(page, locale));
          await usable(button(words.chooseTime));
          await expect(button(words.chooseTime)).toBeDisabled();
          await expect(button(words.chooseTime)).toBeInViewport({ ratio: 1 });
          await usable(button(cart.close));
          await chooseCartSlot(page, locale);
          for (const item of items) await readable(text(item.name));
          await noDelivery(page);
          const submit = button(words.order);
          await usable(submit);
          await submit.click();
          if (count === 3) {
            await expect(text(t.error.generic)).toHaveCount(1);
            await expect(page.getByRole('alert')).toHaveText([t.error.generic]);
            await readable(text(t.error.generic));
            await expect(sheet.getByRole('status')).toHaveCount(0);
            await submit.click();
            await expect(text(t.error.generic)).toHaveCount(0);
          }
          const confirmation = sheet.getByRole('status');
          await expect(confirmation).toContainText('10:15');
          await readable(confirmation);
          for (const item of items) await readable(text(item.name + ' × 1'));
          expect(keys).toHaveLength(count === 3 ? 2 : 1);
          expect(new Set(keys).size).toBe(1);
          await usable(button(market.cart));
          expect(ordered.sort()).toEqual(items.map((item) => item.id).sort());
          await button(market.cart).click();
          await readable(page.getByRole('status').filter({ hasText: market.empty }));
          await expect(cartTime(page, locale)).toHaveCount(0);
          await expect(submit).toHaveCount(0);
          await noDelivery(page);
        });
      }
    });
  }
}
