import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });

test('Mój sklep retries a stalled product list at 320px', async ({ page }) => {
  const app = await serveApp('mobile-business');
  try {
    await page.clock.install();
    await installAuditSession(page, 'owner');
    let reads = 0;
    const name = 'Szampon DN';
    await page.route('**' + auditBase + '/products', (route) => {
      if (++reads === 1) return;
      return route.fulfill({
        json: {
          products: [
            {
              id: 'p',
              name,
              active: true,
              stockQuantity: 3,
              priceGrosze: 2500,
              supplier: null,
              barcode: null,
              inSalonShop: false,
              inMarketplace: false,
              catalogProductId: null,
            },
          ],
          reserved: [],
          sold30Days: [],
        },
      });
    });
    await page.goto(app.url);
    await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
    await expect.poll(() => reads).toBe(1);
    await page.clock.fastForward(31000);
    const banner = page.getByTestId('offline-banner');
    await expect(banner.getByRole('alert')).toHaveText(pl.offline.title);
    await banner.getByRole('button', { name: pl.offline.retry }).click();
    await expect(page.getByText(name, { exact: true })).toBeVisible();
    await expect(banner).toHaveCount(0);
    expect(reads).toBe(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
  } finally {
    app.server.close();
  }
});
