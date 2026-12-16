import { expect, test } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import { mockMarketSalon, openSalonProductFromMarket, recentMarketSalons } from './market-fixture';
import { serveApp } from './mobile-app';

for (const { width, product, fee, total } of [
  { width: 320, product: 45, fee: 15, total: 60 },
  { width: 390, product: 75, fee: 0, total: 75 },
]) {
  test(`guest sees the delivered price before requesting a code at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const app = await serveApp('mobile-client');
    try {
      const salon = { name: 'Studio', slug: 'studio' };
      await recentMarketSalons(page, salon);
      await page.route('**/v1/**', (route) => route.fulfill({ json: {} }));
      await mockMarketSalon(page, salon);
      await page.route('**/v1/public/locations/studio/products', (route) =>
        route.fulfill({
          json: {
            currency: 'PLN',
            fulfillment: ['shipping'],
            shippingPriceGrosze: 1500,
            freeShippingFromGrosze: 6000,
            products: [
              { id: 'serum', name: 'Serum PU', available: true, priceGrosze: product * 100 },
            ],
          },
        }),
      );
      await page.goto(app.url);
      const button = (name: RegExp) => page.getByRole('button', { name });
      await page.getByRole('tab', { name: 'Market', exact: true }).click();
      await button(/^Serum PU,/).click();
      await openSalonProductFromMarket(page, 'Studio', 'Sklep', /^Serum PU,/);
      await button(/Dostawa kurierem/).click();
      const sum = page.getByText(`Razem z dostawą ${total} zł`, { exact: true });
      await enlargeText(sum, width);
      const send = button(/^Wyślij kod$/);
      await send.scrollIntoViewIfNeeded();
      await expect(sum).toBeInViewport({ ratio: 1 });
      await expect(sum.locator('+ [role="button"]')).toHaveAccessibleName('Wyślij kod');
      const threshold = page.getByText('Darmowa dostawa od 60 zł', { exact: true });
      await expect(threshold).toBeHidden();
      await button(/Szczegóły kwoty/).click();
      await expect(threshold).toBeVisible();
      await expect(
        page.getByText(`Produkt ${product} zł + dostawa ${fee} zł = ${total} zł`, { exact: true }),
      ).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    } finally {
      app.server.close();
    }
  });
}
