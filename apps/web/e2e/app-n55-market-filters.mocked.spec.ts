import { expect, test, type Page } from '@playwright/test';
import { fill } from '../../mobile-client/src/i18n';
import { pl } from '../../mobile-client/src/locales/pl';
import {
  marketSummary,
  marketWords,
  productCount,
} from '../../mobile-client/src/screens/marketWords';
import { enlargeText } from './app-audit-client-fixture';
import { mockMarketCountries } from './market-fixture';
import { serveApp } from './mobile-app';

const w = marketWords.pl;
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 800 }, isMobile: true, hasTouch: true });

const brands = ['Gestalt', 'Morgan’s', 'Reuzel'];
const names = ['Pasta matowa', 'Olejek do brody', 'Szampon', 'Pomada'];
const kinds = ['styling', 'beard', 'hair_care', 'styling'];
const salon = (n: number) => ({ slug: 'studio-' + n, name: n ? 'Atelier' : 'Studio L' });
const catalogue = Array.from({ length: 61 }, (_, i) => ({
  id: 'card-' + i,
  name: names[i % 4] + ' ' + (i + 1),
  brand: brands[i % 3]!,
  // The only gift is the last product, which no first page has.
  category: i === 60 ? 'gifts' : kinds[i % 4]!,
  price: 12000 - i * 150,
  seller: i % 2,
}));

/** The catalogue of N54 in small: everything is chosen and counted by the server. */
async function open(page: Page) {
  const asked: URLSearchParams[] = [];
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await mockMarketCountries(page);
  await page.route('**/v1/public/shop/products?*', async (route) => {
    const query = new URL(route.request().url()).searchParams;
    asked.push(query);
    const is = (key: string, value: unknown) => !query.has(key) || query.get(key) === value;
    const found = catalogue.filter(
      (p) =>
        is('category', p.category) &&
        is('brand', p.brand) &&
        is('salon', salon(p.seller).slug) &&
        p.price >= Number(query.get('minPriceGrosze') ?? 0) &&
        p.price <= Number(query.get('maxPriceGrosze') ?? Infinity) &&
        p.name.toLowerCase().includes((query.get('q') ?? '').toLowerCase()),
    );
    if (query.get('sort') === 'priceAsc') found.sort((a, b) => a.price - b.price);
    const size = Number(query.get('pageSize'));
    const from = query.get('cursor') === 'start' ? 0 : Number(query.get('cursor'));
    const unique = <T>(values: T[]) => [...new Set(values)];
    const prices = found.map((p) => p.price);
    await route.fulfill({
      json: {
        products: found.slice(from, from + size).map(({ price, seller, ...p }) => ({
          ...p,
          ean: null,
          description: null,
          photoId: null,
          fromPriceGrosze: price,
          sellerCount: 1,
          offerCount: p.id === 'card-0' ? 3 : 1,
          offers: [
            {
              productId: 'offer-' + p.id,
              priceGrosze: price,
              currency: 'PLN',
              available: true,
              fulfillment: ['pickup_at_salon'],
              salon: { ...salon(seller), city: 'Warszawa', addressLine: 'Prosta 1' },
            },
          ],
        })),
        total: found.length,
        page: 1,
        pageSize: size,
        nextCursor: from + size < found.length ? String(from + size) : null,
        facets: {
          brands: unique(found.map((p) => p.brand)).map((brand) => ({ brand, count: 1 })),
          categories: unique(found.map((p) => p.category)).map((category) => ({
            category,
            count: 1,
          })),
          salons: unique(found.map((p) => p.seller)).map((n) => ({ ...salon(n), count: 1 })),
          available: found.length,
          minPriceGrosze: prices.length ? Math.min(...prices) : null,
          maxPriceGrosze: prices.length ? Math.max(...prices) : null,
        },
      },
    });
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: 'Market', exact: true }).click();
  await expect(page.getByText(marketSummary('pl', 61))).toBeVisible();
  return asked;
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test('all categories are there, the order and the count are of the whole catalogue', async ({
  page,
}, info) => {
  await open(page);
  // No loaded product is a gift, and the category is still there.
  for (const c of ['styling', 'beard', 'hair_care', 'gifts'] as const)
    await expect(button(page, pl.shop.categories[c])).toBeAttached();
  await button(page, pl.shop.all + ' ›').click();
  await button(page, w.sort).click();
  await button(page, w.sort + ', ' + w.low).click();
  // The cheapest product of all comes first, from the far end of the catalogue.
  await expect(page.getByRole('button', { name: /^Pasta matowa 61,/ }).first()).toBeVisible();
  await expect(page.getByText(marketSummary('pl', 61))).toBeVisible();
  await page.screenshot({ path: info.outputPath('sorted.png') });

  await button(page, w.brand).click();
  await button(page, w.brand + ', Reuzel').click();
  await expect(page.getByText(marketSummary('pl', 20))).toBeVisible();
  // The other brands stay to choose from.
  await button(page, w.brand + ', Reuzel')
    .first()
    .click();
  await button(page, w.brand + ', Gestalt').click();
  await expect(page.getByText(marketSummary('pl', 21))).toBeVisible();
  await button(page, pl.shop.categories.gifts).click();
  await expect(page.getByText(marketSummary('pl', 1))).toBeVisible();
  await expect(button(page, pl.shop.categories.beard)).toBeAttached();
  await enlargeText(page.getByText(marketSummary('pl', 1)));
  expect(await fits(page)).toBe(true);
});

test('the filters say how many products they leave before they are set', async ({ page }, info) => {
  const asked = await open(page);
  await button(page, pl.shop.categories.styling).click();
  await expect(page.getByText(marketSummary('pl', 30))).toBeVisible();
  await button(page, w.filters).click();
  await expect(button(page, fill(w.show, { count: productCount('pl', 30) }))).toBeVisible();
  await page
    .getByRole('slider', { name: w.price + ' ' + w.max })
    .evaluate((el: HTMLInputElement) => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(el, '5000');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const show = page.getByRole('button', { name: /^Pokaż / });
  await expect(show).toHaveText('Pokaż 7 produktów');
  await page.screenshot({ path: info.outputPath('filters.png') });
  expect(await fits(page)).toBe(true);
  await show.click();
  await expect(page.getByText(marketSummary('pl', 7))).toBeVisible();
  expect(asked.at(-1)!.get('maxPriceGrosze')).toBe('5000');
  expect(asked.at(-1)!.get('category')).toBe('styling');
});

test('a product with several sizes is opened, not put into the basket by its cheapest one', async ({
  page,
}) => {
  await open(page);
  await expect(page.getByRole('button', { name: /^Pasta matowa 1, .*od 120/ })).toBeVisible();
  await expect(button(page, w.choose + ': Pasta matowa 1')).toBeVisible();
});
