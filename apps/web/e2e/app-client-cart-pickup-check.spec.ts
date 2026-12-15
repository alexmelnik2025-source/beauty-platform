import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { cartText, marketText } from '../../mobile-client/src/shop';
import { enlargeText } from './app-audit-client-fixture';
import { openClientTab } from './client-tabs';
import { recentMarketSalons, salonStock } from './market-fixture';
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
  const tabs = (await locator.page().getByRole('tablist').boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(tabs.y + 1);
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
          await mockShop(page, locale);
          const ordered: string[] = [];
          let failOnce = count === 3;
          await page.route('**/v1/client/appointments/previous/products/pickup', (r) => {
            expect(r.request().method()).toBe('POST');
            if (failOnce) {
              failOnce = false;
              return r.fulfill({ status: 500, json: {} });
            }
            const { productId, quantity } = r.request().postDataJSON();
            expect(quantity).toBe(1);
            ordered.push(productId);
            return r.fulfill({ json: { products } });
          });
          await page.goto(app.url);
          await openClientTab(page, 'market');
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          const text = (value: string) => page.getByText(value, { exact: true });
          await enlargeText(page.getByRole('heading', { name: market.title, exact: true }), width);
          const items = products.slice(0, count);
          for (const item of items)
            await button(market.add + ': ' + item.name + ', ' + salon.name).click();
          await button(market.cart + ', ' + count).click();
          await readable(text(cart.count + ': ' + count));
          await readable(
            text(t.visitProducts.total.replace('{amount}', count === 1 ? '15 zł' : '90 zł')),
          );
          for (const item of items) {
            await readable(text(item.name));
            await usable(button(market.remove + ': ' + item.name + ', ' + salon.name));
          }
          await noDelivery(page);
          await usable(button(cart.pickup));
          await button(cart.pickup).click();
          await usable(button(market.cart));
          for (const item of items) await readable(text(item.name));
          await noDelivery(page);
          await usable(button(cart.hold));
          await button(cart.hold).click();
          if (count === 3) {
            await expect(text(t.error.generic)).toHaveCount(1);
            await expect(page.getByRole('alert')).toHaveText([t.error.generic]);
            await readable(text(t.error.generic));
            await expect(text(t.visitProducts.pickupOrdered)).toHaveCount(0);
            await button(cart.hold).click();
            await expect(text(t.error.generic)).toHaveCount(0);
          }
          const confirmations = page
            .getByRole('status')
            .filter({ hasText: t.visitProducts.pickupOrdered });
          await expect(confirmations).toHaveCount(count);
          for (const confirmation of await confirmations.all()) await readable(confirmation);
          expect(ordered.sort()).toEqual(items.map((item) => item.id).sort());
          await button(market.cart).click();
          await readable(page.getByRole('status').filter({ hasText: market.empty }));
          await expect(button(cart.pickup)).toHaveCount(0);
          await noDelivery(page);
        });
      }
    });
  }
}
