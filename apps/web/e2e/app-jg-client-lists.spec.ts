import { expect, test, type Page, type Route } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { SHOP_CATEGORIES } from '../../mobile-client/src/shop';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 390, height: 844 }, locale: 'pl' });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function reachEnd(page: Page, heading: string) {
  await page.getByRole('heading', { name: heading, exact: true }).evaluate((el) => {
    let scroll = el.parentElement;
    while (scroll && !['scroll', 'auto'].includes(getComputedStyle(scroll).overflowY))
      scroll = scroll.parentElement;
    if (!scroll) throw Error('Missing scroll container');
    scroll.scrollTop = scroll.scrollHeight;
  });
}

test('browse, scroll and filter 200 products', async ({ page }) => {
  const products = Array.from({ length: 200 }, (_, i) => ({
    id: String(i),
    name: 'JG Product ' + i,
    offers: [],
    fromPriceGrosze: 0,
    category: SHOP_CATEGORIES[Math.floor(i / 20) % SHOP_CATEGORIES.length],
  }));
  let delayed: Route | undefined;
  await page.route('**/v1/public/shop/products?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('q') === 'previous') {
      delayed = route;
      return;
    }
    const matches = products.filter(
      (p) =>
        (!params.get('category') || p.category === params.get('category')) &&
        p.name.includes(params.get('q') ?? ''),
    );
    return route.fulfill({ json: { products: matches, total: matches.length, page: 1 } });
  });
  await page.clock.install();
  await page.goto(app.url);
  await page.getByRole('button', { name: pl.shop.entry }).click();
  const rows = page.getByRole('button', { name: /^JG Product / });
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeLessThan(100);
  await expect(async () => {
    await reachEnd(page, pl.shop.title);
    await expect(page.getByText('JG Product 199', { exact: true })).toBeInViewport({
      timeout: 50,
    });
  }).toPass({ intervals: [16], timeout: 10000 });
  await page.getByRole('button', { name: pl.shop.categories.beard, exact: true }).click();
  await expect(page.getByText('JG Product 40', { exact: true })).toBeVisible();
  const search = page.getByRole('searchbox', { name: pl.shop.search });
  await search.fill('previous');
  await page.clock.fastForward(350);
  await expect.poll(() => Boolean(delayed)).toBe(true);
  await search.fill('Product 49');
  await page.clock.fastForward(350);
  await expect(rows).toHaveCount(1);
  await delayed!.fulfill({ json: { products: [], page: 1, total: 0 } });
  await rows.click();
  await expect(page.getByRole('heading', { name: 'JG Product 49' })).toBeVisible();
});

test('browse, scroll and filter 300 salons', async ({ page }) => {
  const salons = Array.from({ length: 300 }, (_, i) => ({
    slug: 'jg-' + i,
    name: 'JG Salon ' + i,
    latitude: null,
    longitude: null,
    city: 'Warszawa',
    addressLine: 'Jasna',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    languages: [],
    todayHours: [],
    rating: null,
    distanceKm: null,
    priceFromGrosze: null,
  }));
  await page.route('**/v1/public/locations?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const matches = salons.filter(
      (s, i) => s.name.includes(params.get('q') ?? '') && (!params.has('openNow') || i % 2 === 0),
    );
    const pageNo = Number(params.get('page') ?? 1);
    return route.fulfill({
      json: {
        items: matches.slice((pageNo - 1) * 50, pageNo * 50),
        page: pageNo,
        total: matches.length,
        pageCount: Math.ceil(matches.length / 50),
        specialtyCounts: {},
        languageCounts: {},
        openNowCount: 150,
      },
    });
  });
  await page.clock.install();
  await page.goto(app.url);
  await page.getByRole('button', { name: pl.catalog.searchGo, exact: true }).click();
  await page.getByRole('button', { name: pl.catalog.viewList, exact: true }).click();
  for (let pageNumber = 1; pageNumber <= 6; pageNumber++) {
    const last = page.getByRole('article', {
      name: 'JG Salon ' + (pageNumber * 50 - 1),
      exact: true,
    });
    await expect(async () => {
      await reachEnd(page, pl.catalog.title);
      await expect(last).toBeInViewport({ timeout: 50 });
    }).toPass({ intervals: [16], timeout: 15000 });
    if (pageNumber < 6) {
      const nextPage = page.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          url.pathname === '/v1/public/locations' &&
          url.searchParams.get('page') === String(pageNumber + 1)
        );
      });
      await page.getByRole('button', { name: pl.catalog.more }).click();
      await nextPage;
    }
  }
  const mounted = await page.getByRole('article').count();
  expect(mounted).toBeLessThan(150);
  await page.getByRole('button', { name: pl.catalog.openNow + ' (150)' }).click();
  await expect(page.getByRole('article', { name: 'JG Salon 2', exact: true })).toBeVisible();
  await expect(page.getByRole('article', { name: 'JG Salon 1', exact: true })).toHaveCount(0);
  await page.getByRole('searchbox', { name: pl.catalog.search }).fill('Salon 298');
  await page.clock.fastForward(350);
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByRole('article')).toHaveAccessibleName('JG Salon 298');
});
