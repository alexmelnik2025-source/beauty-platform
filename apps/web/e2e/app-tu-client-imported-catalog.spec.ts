import { expect, test, type Locator } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import { mockMarketSalon, recentMarketSalons, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

const salon = { name: 'Studio TU', slug: 'studio-tu' };
const products = Array.from({ length: 48 }, (_, index) => ({
  id: 'product-' + index,
  catalogProductId: 'import-' + index,
  brand: 'London Grooming',
  name: `No. ${index} Professional Beard Balm with Bergamot and Sandalwood Extra Strong Hold 100 ml`,
  category: 'beard',
  description: null,
  priceGrosze: 8990 + index,
  available: index !== 1,
  photoId: index === 1 ? null : 'balm',
}));

async function checkCard(card: Locator, index: number, width: number) {
  const title = card.getByText(products[index]!.name, { exact: true });
  await expect(title).toBeVisible();
  expect(await title.evaluate((el) => getComputedStyle(el).webkitLineClamp)).toBe('2');
  const box = (await card.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
  const price = card.getByText(index === 0 ? '89,90 zł' : '89,91 zł', { exact: true });
  await expect(price).toBeVisible();
  expect((await price.boundingBox())!.y).toBeGreaterThanOrEqual(
    (await title.boundingBox())!.y + (await title.boundingBox())!.height - 1,
  );
}

for (const width of [320, 390]) {
  test(`imported products in Market and salon at ${width}px and 130%`, async ({ page }) => {
    const app = await serveApp('mobile-client');
    try {
      await page.setViewportSize({ width, height: 844 });
      await page.route('**/v1/**', (r) => r.fulfill({ json: {} }));
      await recentMarketSalons(page, salon);
      await mockMarketSalon(page, salon);
      await page.route('**/v1/public/locations/studio-tu/products', (r) =>
        r.fulfill({ json: salonStock(products) }),
      );
      await page.route('**/v1/public/photos/balm', (r) =>
        r.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="white"/><rect x="110" y="40" width="80" height="220"/></svg>',
        }),
      );
      await page.goto(app.url);
      await page.getByRole('tab', { name: 'Market', exact: true }).click();
      const card = (index: number) =>
        page.getByRole('button', {
          name: new RegExp('^No. ' + index + ' .*London Grooming, 89,9' + index + ' zł'),
        });
      await enlargeText(card(0).getByText(products[0]!.name), width);
      await checkCard(card(0), 0, width);
      await checkCard(card(1), 1, width);
      await expect(card(0).getByRole('img')).toBeVisible();
      await expect(card(1).getByRole('img')).toHaveCount(0);
      await expect(card(1)).toContainText('Chwilowo brak');
      await expect(page.getByRole('button', { name: /^Dodaj do koszyka: No. 1 / })).toHaveCount(0);
      const last = page.getByRole('button', { name: /^No. 47 / });
      await expect(last).toHaveCount(0);
      await page.mouse.move(width / 2, 650);
      await expect(async () => {
        await page.mouse.wheel(0, 10000);
        await expect(last).toBeInViewport({ timeout: 500 });
      }).toPass({ timeout: 15000 });
      await last.click();
      await page.getByRole('link', { name: salon.name, exact: true }).click();
      await page.getByRole('tab', { name: 'Sklep', exact: true }).click();
      await checkCard(card(0), 0, width);
      // What is sold out comes last, in the full list only.
      await expect(card(1)).toHaveCount(0);
      await page.getByRole('button', { name: /^Sklep: Wszystko/ }).click();
      await checkCard(card(1), 1, width);
      await card(1).click();
      await expect(page.getByRole('heading', { name: products[1]!.name })).toBeVisible();
      await expect(page.getByRole('status')).toHaveText('Chwilowo brak');
    } finally {
      app.server.close();
    }
  });
}

test('the Market draws only the products near the screen at any height', async ({ page }) => {
  const app = await serveApp('mobile-client');
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('**/v1/**', (r) => r.fulfill({ json: {} }));
    await recentMarketSalons(page, salon);
    await mockMarketSalon(page, salon);
    await page.route('**/v1/public/locations/studio-tu/products', (r) =>
      r.fulfill({ json: salonStock(products) }),
    );
    await page.goto(app.url);
    await page.getByRole('tab', { name: 'Market', exact: true }).click();
    const cards = page.getByRole('button', { name: /^No\. \d+ / });
    await expect(cards.first()).toBeVisible();
    const drawn: number[] = [];
    // The end of the drawn area passes a whole row and the space after it.
    for (let height = 800; height < 920; height += 4) {
      await page.setViewportSize({ width: 390, height });
      await page.waitForTimeout(350);
      drawn.push(await cards.count());
    }
    expect(Math.max(...drawn), drawn.join(' ')).toBeLessThanOrEqual(24);
  } finally {
    app.server.close();
  }
});
