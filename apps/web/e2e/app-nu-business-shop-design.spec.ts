import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { expect, test } from '@playwright/test';
import type { ProductList } from '../../mobile-business/src/api';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';
import { backInShop, openCourier, openShopSettings, openStock } from './shop-screens';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

const t = DICTIONARIES.pl;
for (const width of [320, 390]) {
  test.describe(`Sklep · ${width}px`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    test('keeps the catalogue row, stock actions and settings reachable', async ({ page }) => {
      await installAuditSession(page, 'owner');
      const name = 'Odżywka do włosów kręconych';
      await page.route('**' + auditBase + '/products', (route) =>
        route.fulfill({
          json: {
            products: [
              {
                id: 'nu',
                name,
                active: true,
                priceGrosze: 2500,
                stockQuantity: 2,
                lowStockAt: 3,
                effectiveLowStockAt: 3,
                lowStock: true,
                supplier: null,
                barcode: null,
                purchasePriceGrosze: null,
                catalogProductId: null,
                inSalonShop: true,
                inMarketplace: false,
              },
            ],
            reserved: [],
            sold30Days: [],
          } satisfies ProductList,
        }),
      );
      await page.goto(app.url);
      const tab = (name: string) => page.getByRole('tab', { name, exact: true });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await tab(t.shop.open).click();
      await expect(tab('Magazyn')).toHaveCount(0);
      await expect(page.getByTestId('products')).toHaveCount(1);
      const row = button(name);
      await row.scrollIntoViewIfNeeded();
      const bounds = await row.boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
      await expect(row).not.toContainText(t.navigation.active);
      await expect(row).not.toContainText(t.products.onSalonPage);
      await expect(row).not.toContainText(t.products.lowBadge);
      await row.click();
      await expect(row).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByTestId('products-search')).toHaveCount(0);
      await expect(page.getByRole('switch', { name: simpleShopWords.pl.salon })).toBeChecked();
      await expect(page.getByRole('switch', { name: simpleShopWords.pl.market })).toBeDisabled();
      await expect(button(t.shop.pick)).toHaveCount(0);
      await button(t.navigation.more).click();
      await expect(button(t.shop.pick)).toBeVisible();
      await button(t.shop.back).click();
      await openShopSettings(page);
      await expect(
        page.getByRole('heading', { name: t.businessMenu.shopSettings, exact: true }),
      ).toBeVisible();
      await openCourier(page);
      const courier = page.getByRole('switch', { name: t.shipping.enable });
      await expect(courier).toBeVisible();
      await expect(courier).not.toBeChecked();
      await expect(button(t.shipping.save)).toHaveCount(0);
      await expect(button(t.sellerProfile.title)).toBeVisible();
      await backInShop(page);
      await openStock(page);
      await expect(button(t.products.delivery)).toBeVisible();
      await expect(button(t.products.stocktake)).toBeVisible();
      await backInShop(page);
      await backInShop(page);
      await expect(row).toBeVisible();
    });
  });
}
