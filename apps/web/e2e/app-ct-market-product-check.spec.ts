import { formatKm } from '../../mobile-client/src/format';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { marketWords } from '../../mobile-client/src/screens/marketWords';
import { marketText } from '../../mobile-client/src/shop';
import { enlargeText } from './app-audit-client-fixture';
import { recentMarketSalons, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({
  isMobile: true,
  geolocation: { latitude: 52.2, longitude: 21 },
  permissions: ['geolocation'],
});
const salons = [
  { slug: 'park', name: 'Park' },
  { slug: 'luna', name: 'Luna' },
  { slug: 'nova', name: 'Nova' },
];
const oil = { id: 'oil', name: 'Oil', category: 'beard', available: true, priceGrosze: 1000 };
const stock = (slug: string) => '**/v1/public/locations/' + slug + '/products';
async function open(page: Page, width: number, tab: string) {
  await page.setViewportSize({ width, height: 780 });
  await page.goto(app.url);
  await page.getByRole('tab', { name: tab, exact: true }).click();
  await enlargeText(page.getByRole('heading', { name: 'Market', exact: true }), width);
}
async function target(control: Locator) {
  await expect(control).toBeVisible();
  await control.scrollIntoViewIfNeeded();
  const box = (await control.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(
    await control.evaluate(
      (el) =>
        el.getBoundingClientRect().left >= -1 &&
        el.getBoundingClientRect().right <= innerWidth + 1 &&
        el.scrollWidth <= el.clientWidth + 1 &&
        document.documentElement.scrollWidth <= innerWidth,
    ),
    control.toString(),
  ).toBe(true);
}
for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    const t = DICTIONARIES[locale],
      w = marketWords[locale];
    for (const width of [320, 390]) {
      test('Market size, distance, hearts and price draft at 130% / ' + width, async ({ page }) => {
        await recentMarketSalons(page, ...salons);
        await page.addInitScript(() => {
          const original = Storage.prototype.setItem;
          Storage.prototype.setItem = function (key, value) {
            if (key === 'beauty.market.saved') throw new Error('Storage disabled');
            original.call(this, key, value);
          };
        });
        await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
        let release!: () => void;
        const wait = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route('**/v1/public/locations?*', async (r) => {
          const q = new URL(r.request().url()).searchParams.get('q');
          if (q === 'Park') await wait;
          await r.fulfill({ json: { items: salons.map((s, i) => ({ ...s, distanceKm: i + 1 })) } });
        });
        for (const [i, s] of salons.entries()) {
          const size = (n: number, priceGrosze: number) => ({
            ...oil,
            id: s.slug + n,
            catalogProductId: 'oil',
            variantLabel: n + ' ml',
            priceGrosze,
          });
          await page.route(stock(s.slug), (r) =>
            r.fulfill({
              json: salonStock([
                ...(i !== 2 ? [size(50, 1000 + i * 100)] : []),
                ...(i !== 0 ? [size(100, 3000 - i * 100)] : []),
              ]),
            }),
          );
        }
        await open(page, width, t.navigation.market);
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await button(t.shop.all).click();
        await target(button(w.filters));
        await button(w.filters).click();
        const low = page.getByRole('slider', { name: w.price + ' ' + w.min });
        const high = page.getByRole('slider', { name: w.price + ' ' + w.max });
        await target(low);
        await target(high);
        await low.press('End');
        await expect(low).toHaveValue('2900');
        await expect(high).toHaveAttribute('aria-valuemin', '2900');
        await target(button(t.salon.back));
        await button(t.salon.back).click();
        await button(w.filters).click();
        await expect(low).toHaveValue('1000');
        await button(t.salon.back).click();
        const heart = button(w.save + ': Oil');
        await target(heart);
        await heart.dblclick();
        await expect(heart).toHaveAttribute('aria-pressed', 'false');
        await heart.click({ clickCount: 3 });
        await expect(button(w.unsave + ': Oil')).toHaveAttribute('aria-pressed', 'true');
        await page.getByRole('button', { name: /^Oil,/ }).click();
        await target(button(w.unsave + ': Oil'));
        const luna = page.getByRole('radio', { name: /Luna/ });
        await target(luna);
        await luna.click();
        await target(button(w.nearest));
        const pending = page.waitForRequest(
          (r) => new URL(r.url()).searchParams.get('q') === 'Park',
        );
        await button(w.nearest).click();
        await pending;
        await target(button('100 ml'));
        await button('100 ml').click();
        await expect(luna).toBeChecked();
        const first = page.getByRole('radio').first();
        await expect(first).toContainText('Luna');
        await expect(first).toContainText(fill(t.catalog.distance, { km: formatKm(2, locale) }));
        const nova = page.getByRole('radio', { name: /Nova/ });
        const novaDistance = fill(t.catalog.distance, { km: formatKm(3, locale) });
        await expect(nova).toContainText(novaDistance);
        const done = page.waitForResponse((r) => new URL(r.url()).searchParams.get('q') === 'Park');
        release();
        await done;
        await expect(nova).toContainText(novaDistance);
        await button('50 ml').click();
        await expect(luna).toBeChecked();
        await expect(page.getByRole('radio', { name: /Park/ })).toContainText(
          fill(t.catalog.distance, { km: formatKm(1, locale) }),
        );
        await button('100 ml').click();
        await expect(first).toContainText('Luna');
        await expect(first).toContainText(fill(t.catalog.distance, { km: formatKm(2, locale) }));
        await expect(nova).toContainText(novaDistance);
        await expect(luna).toBeChecked();
      });
    }
  });
}
test('Retry keeps the open product and basket across failure and missing stock', async ({
  page,
}) => {
  const t = DICTIONARIES.pl,
    labels = marketText.pl;
  await recentMarketSalons(page, ...salons);
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  let attempt = 0;
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const offer = (salon: (typeof salons)[number], productId: string, priceGrosze: number) => ({
    salon: { city: '', addressLine: '', ...salon },
    productId,
    priceGrosze,
    available: true,
    currency: 'PLN',
    fulfillment: ['pickup_at_salon'],
  });
  const card = (id: string, name: string, at: (typeof salons)[number], price: number) => ({
    ...oil,
    id,
    name,
    fromPriceGrosze: price,
    ean: null,
    offers: [offer(at, id, price)],
  });
  const oilCard = card('oil', 'Oil', salons[0]!, oil.priceGrosze);
  // Listed, then a lost answer, then the oil is gone from the shop.
  await page.route('**/v1/public/shop/products?*', async (r) => {
    attempt++;
    if (attempt === 2) {
      await wait;
      return r.fulfill({ status: 500, json: {} });
    }
    const products = [card('gel', 'Gel', salons[1]!, 2000)];
    if (attempt === 1) products.push(oilCard);
    return r.fulfill({ json: { products, page: 1, pageSize: 24, total: products.length } });
  });
  await page.route('**/v1/public/shop/products/oil', (r) => r.fulfill({ json: oilCard }));
  await open(page, 320, t.navigation.market);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button(labels.add + ': Oil, Park').click();
  await page.getByRole('searchbox', { name: t.shop.search }).fill('o');
  await expect.poll(() => attempt).toBe(2);
  release();
  await expect(button(t.retry)).toBeVisible();
  await expect(button(labels.cart + ', 1')).toBeVisible();
  await button(t.retry).click();
  await expect(page.getByRole('button', { name: /^Gel,/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Oil,/ })).toHaveCount(0);
  await expect(button(t.retry)).toHaveCount(0);
  await button(labels.cart + ', 1').click();
  await expect(button(labels.remove + ': Oil, Park')).toBeVisible();
});
test('One price needs no slider', async ({ page }) => {
  await recentMarketSalons(page, ...salons.slice(0, 1));
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await page.route(stock('park'), (r) => r.fulfill({ json: salonStock([oil]) }));
  await open(page, 390, DICTIONARIES.pl.navigation.market);
  await page.getByRole('button', { name: DICTIONARIES.pl.shop.all, exact: true }).click();
  await page.getByRole('button', { name: marketWords.pl.filters, exact: true }).click();
  await expect(page.getByRole('switch', { name: marketWords.pl.available })).toBeVisible();
  await expect(page.getByRole('slider')).toHaveCount(0);
});
