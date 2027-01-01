import { basketParts } from '../../mobile-client/src/locales/basketParts';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import {
  marketSummary,
  marketWords,
  productCount,
} from '../../mobile-client/src/screens/marketWords';
import { cartText, marketText } from '../../mobile-client/src/shop';
import { enlargeText } from './app-audit-client-fixture';
import {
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

const salon = { slug: 'jasna', name: 'Studio Jasna' };
const oil = {
  id: 'oil',
  name: 'Oil',
  category: 'beard',
  brand: 'A',
  available: true,
  priceGrosze: 2500,
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function openMarket(page: Page, width: number, tab: string) {
  await page.setViewportSize({ width, height: 720 });
  await page.goto(app.url);
  await page.getByRole('tab', { name: tab, exact: true }).click();
  await enlargeText(page.getByRole('heading', { name: 'Market', exact: true }), width);
}

async function checkTarget(control: Locator) {
  await expect(control).toBeVisible();
  await control.scrollIntoViewIfNeeded();
  expect(
    await control.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return (
        box.width >= 44 &&
        box.height >= 44 &&
        box.left >= -1 &&
        box.right <= innerWidth + 1 &&
        el.scrollWidth <= el.clientWidth + 1 &&
        el.scrollHeight <= el.clientHeight + 1 &&
        document.documentElement.scrollWidth <= innerWidth
      );
    }),
    control.toString(),
  ).toBe(true);
}

for (const locale of ['ru', 'pl', 'uk', 'en'] as const) {
  test.describe(locale, () => {
    test.use({ locale, isMobile: true });
    const t = DICTIONARIES[locale],
      words = marketWords[locale],
      labels = marketText[locale];
    for (const width of [320, 390]) {
      test('Market controls and keyboard selection at 130% and ' + width, async ({ page }) => {
        const salons = [
          salon,
          { slug: 'polna', name: 'Studio Polna' },
          { slug: 'park', name: 'Studio Park' },
        ];
        await recentMarketSalons(page, ...salons);
        await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
        for (const [i, s] of salons.entries()) {
          await page.route('**/v1/public/locations/' + s.slug + '/products', (r) =>
            r.fulfill({
              json: salonStock([
                ...(i === 0 ? [oil] : []),
                {
                  ...oil,
                  id: 'mask-' + i,
                  catalogProductId: 'mask',
                  name: 'Mask',
                  category: 'hair_care',
                  brand: 'B',
                  available: i !== 2,
                  priceGrosze: 3000 + i * 500,
                },
              ]),
            }),
          );
        }
        await openMarket(page, width, t.navigation.market);
        const press = (name: string) => button(page, name);
        const choose = press(words.choose + ': Mask');
        await expect(page.getByText(marketSummary(locale, 2), { exact: true })).toBeVisible();
        await press(t.shop.all).click();
        for (const control of [
          page.getByRole('searchbox', { name: t.shop.search }),
          press(words.saved),
          press(words.save + ': Oil'),
          press(labels.add + ': Oil, Studio Jasna'),
          press(words.sort),
          press(words.brand),
          press(words.salon),
          press(words.filters),
          choose,
        ])
          await checkTarget(control);
        await press(words.filters).click();
        const low = page.getByRole('slider', { name: words.price + ' ' + words.min });
        const high = page.getByRole('slider', { name: words.price + ' ' + words.max });
        await checkTarget(page.getByRole('switch', { name: words.available }));
        await checkTarget(low);
        await checkTarget(high);
        await low.press('End');
        await expect(low).toHaveValue('4000');
        // Even at equal values, the lower thumb can be dragged away from the upper one.
        const track = (await low.boundingBox())!;
        await page.mouse.move(track.x + track.width - 22, track.y + 6);
        await page.mouse.down();
        await page.mouse.move(track.x + 22, track.y + 6, { steps: 4 });
        await page.mouse.up();
        await expect(low).toHaveValue('2500');
        await expect(high).toHaveValue('4000');
        await low.press('End');
        await press(fill(words.show, { count: productCount(locale, 1) })).click();
        await expect(press(words.save + ': Oil')).toHaveCount(0);
        // The chosen price stays when the server answers with another category.
        await press(t.shop.categories.beard).click();
        await expect(page.getByRole('status')).toHaveText(t.shop.noMatch);
        await expect(page.getByText(productCount(locale, 0), { exact: true })).toHaveCount(0);
        await press(t.catalog.clearLanguages).click();
        const search = page.getByRole('searchbox', { name: t.shop.search });
        await search.fill('missing');
        await expect(page.getByRole('status')).toHaveText(t.shop.noMatch);
        await press(t.catalog.clearLanguages).click();
        await expect(search).toHaveValue('');
        await choose.click();
        const group = page.getByRole('radiogroup', { name: words.where });
        const first = group.getByRole('radio', { name: /Studio Jasna/ });
        const next = group.getByRole('radio', { name: /Studio Polna/ });
        await checkTarget(first);
        await expect(first).toBeChecked();
        await expect(group.getByRole('radio', { name: /Studio Park/ })).toBeDisabled();
        await first.press('ArrowDown');
        await expect(next).toBeFocused();
        await expect(next).toBeChecked();
        await next.press('ArrowRight');
        await expect(first).toBeFocused();
        await first.press('ArrowUp');
        await expect(next).toBeChecked();
        const add = page.getByRole('button', { name: words.add + ' · 35' });
        await checkTarget(add);
        await add.press('Enter');
        await expect(press(labels.remove + ': Mask, B, Studio Polna')).toBeVisible();
      });
      if (locale === 'ru')
        test(
          'Market retries a network failure and rolls back a rejected item at ' + width,
          async ({ page }) => {
            await recentMarketSalons(page, salon);
            await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'tg'));
            await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
            await page.route('**/v1/client/me', (r) =>
              r.fulfill({ json: { email: 'tg@example.test', locale } }),
            );
            await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
            await page.route('**/v1/client/appointments?scope=*', (r) =>
              r.fulfill({
                json: {
                  items: r.request().url().endsWith('past')
                    ? [{ id: 'visit', salon, status: 'completed' }]
                    : [],
                },
              }),
            );
            let offline = true;
            await page.route('**/v1/public/locations/jasna/products', (r) =>
              offline ? r.abort() : r.fulfill({ json: salonStock([oil]) }),
            );
            await page.route('**/v1/client/appointments/visit/products/used', (r) =>
              r.fulfill({ json: { products: [oil] } }),
            );
            await mockCartSchedule(page, salon.slug);
            await page.route('**/v1/client/locations/jasna/shop/pickups', (r) => {
              expect(r.request().postDataJSON()).toEqual({
                locale: 'ru',
                pickupAt: cartSlot.pickupAt,
                items: [{ productId: oil.id, quantity: 1 }],
              });
              return r.fulfill({ status: 409, json: { error: { code: 'OUT_OF_STOCK' } } });
            });
            await openMarket(page, width, t.navigation.market);
            await expect(page.getByRole('alert')).toHaveText(t.error.network);
            offline = false;
            const press = (name: string) => button(page, name);
            await press(t.retry).click();
            await press(labels.add + ': Oil, Studio Jasna').click();
            await press(labels.cart + ', 1').click();
            await chooseCartSlot(page, 'ru');
            await press(basketParts.ru.order).click();
            await expect(
              page.getByRole('dialog').getByText(t.shop.soldOut, { exact: true }),
            ).toBeVisible();
            await expect(page.getByRole('status')).toHaveText(labels.empty);
            await press(cartText.ru.close).click();
            await expect(press(labels.cart)).toBeVisible();
            await expect(press(labels.cart + ', 1')).toHaveCount(0);
            await expect(page.getByRole('button', { name: /^Oil,/ })).toContainText(t.shop.soldOut);
          },
        );
    }
  });
}
