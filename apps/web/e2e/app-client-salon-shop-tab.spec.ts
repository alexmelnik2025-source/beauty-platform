import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { mockMarketSalon, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const salon = { slug: 'shop-tab', name: 'Studio Jasna' };
const products = Array.from({ length: 8 }, (_, i) => ({
  id: 'p' + i,
  name: 'Pasta matowa do włosów ' + i,
  brand: 'Forma',
  category: 'styling',
  // The first one is sold out: what can be bought goes before it.
  available: i !== 0,
  priceGrosze: 9000 + i * 100,
  photoId: 'jar',
}));

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ locale: 'pl' });

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 800 });
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await page.route('**/v1/public/photos/jar', (r) =>
    r.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="160" height="160" fill="#fff"/><rect x="36" y="58" width="88" height="44" rx="8" fill="#333"/></svg>',
    }),
  );
  await mockMarketSalon(page, salon);
}
const shop = '**/v1/public/locations/shop-tab/products';
const card = (page: Page, n: number) =>
  page.getByRole('button', { name: new RegExp('^Pasta matowa do włosów ' + n + ',') });

for (const width of [320, 390]) {
  test('the salon page shows its shop between services and team at ' + width, async ({ page }) => {
    await open(page, width);
    await page.route(shop, (r) => r.fulfill({ json: salonStock(products) }));
    await page.goto(app.url + '/pl/b/' + salon.slug);
    const bar = page.getByRole('tablist').first();
    const tab = bar.getByRole('tab', { name: t.shop.title, exact: true });
    await expect(bar.getByRole('tab')).toHaveText([
      t.salon.servicesTab,
      t.shop.title,
      t.salon.teamTab,
      t.salonReviews.title,
      t.salon.about,
    ]);
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(card(page, 1)).toBeInViewport();
    const [first, second] = [await card(page, 1).boundingBox(), await card(page, 2).boundingBox()];
    expect(first!.y).toBeCloseTo(second!.y, 0);
    expect(second!.x).toBeGreaterThan(first!.x + first!.width);
    expect(second!.x + second!.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: 'e2e/screenshots/salon-shop-tab-' + width + '.png' });

    // Six at first; the full list, with the sold-out product last, only when asked.
    await expect(page.getByRole('button', { name: /^Pasta matowa/ })).toHaveCount(6);
    await expect(card(page, 0)).toHaveCount(0);
    await page.getByRole('button', { name: /^Sklep: Wszystko \(8\)$/ }).click();
    await expect(page.getByRole('button', { name: /^Pasta matowa/ })).toHaveCount(8);
    await expect(page.getByRole('button', { name: /^Pasta matowa/ }).last()).toHaveAccessibleName(
      /do włosów 0, .*Chwilowo brak$/,
    );

    // Back from a product the page stays at the shop.
    await card(page, 5).scrollIntoViewIfNeeded();
    const place = (await card(page, 5).boundingBox())!.y;
    await card(page, 5).click();
    await expect(page.getByRole('heading', { name: 'Pasta matowa do włosów 5' })).toBeVisible();
    await page.getByRole('button', { name: t.salon.back, exact: true }).first().click();
    await expect(card(page, 5)).toBeInViewport();
    await expect.poll(async () => (await card(page, 5).boundingBox())!.y).toBeCloseTo(place, -1);

    // Large text stays inside the screen.
    await enlargeText(bar.getByText(t.shop.title), width);
    const large = (await card(page, 1).boundingBox())!;
    expect(large.x + large.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

for (const [what, answer] of [
  ['without products', { json: salonStock([]) }],
  ['whose shop does not answer', { status: 500, json: {} }],
] as const)
  test('a salon ' + what + ' has no shop tab and no error', async ({ page }) => {
    await open(page, 390);
    const answered = page.waitForResponse(shop);
    await page.route(shop, (r) => r.fulfill(answer));
    await page.goto(app.url + '/pl/b/' + salon.slug);
    await answered;
    await expect(page.getByRole('heading', { name: salon.name })).toBeVisible();
    await expect(page.getByRole('tab', { name: t.salon.teamTab, exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: t.shop.title, exact: true })).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
