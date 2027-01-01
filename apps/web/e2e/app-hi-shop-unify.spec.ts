import { openImport } from './product-import';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';
import { backInShop, openShopSettings, openStock } from './shop-screens';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());

for (const language of ['pl', 'en'] as const) {
  for (const width of [320, 390, 1280]) {
    test.describe(`${language}, ${width}px`, () => {
      test.use({ locale: language, viewport: { width, height: 844 }, isMobile: true });
      test('shop managers edit catalogue and stock from the same product', async ({ page }) => {
        await installAuditSession(page, language === 'pl' ? 'owner' : 'manager');
        const t = DICTIONARIES[language];
        const p = t.products;
        const product = {
          id: 'wax',
          name: 'Pomada do włosów',
          active: true,
          priceGrosze: 2500,
          stockQuantity: 2,
          lowStockAt: 3,
          effectiveLowStockAt: 3,
          lowStock: true,
          purchasePriceGrosze: 1000,
          supplier: 'Studio',
          barcode: 'HI123',
          inSalonShop: true,
          inMarketplace: false,
          catalogProductId: null,
        };
        await page.route('**' + auditBase + '/products', (route) =>
          route.fulfill({ json: { products: [product], sold30Days: [] } }),
        );
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const menu = page.getByRole('tab', { name: t.navigation.more, exact: true });
        await Promise.all([
          page.waitForResponse('**/v1/organizations/org/locations'),
          page.goto(app.url),
        ]);
        await menu.click();
        await expect(button(t.navigation.inventory)).toHaveCount(0);
        await Promise.all([
          page.waitForResponse('**' + auditBase + '/products'),
          page.getByRole('tab', { name: t.shop.open, exact: true }).click(),
        ]);
        const row = button(product.name);
        await expect(row).toHaveCount(1);
        const font = () =>
          row.getByText(product.name).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const original = await font();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        await expect.poll(font).toBeCloseTo(original * 1.3, 1);
        await expectAuditTextFits(row);
        await expect(row).not.toContainText(p.onSalonPage);
        await expect(row).not.toContainText(p.lowBadge);
        await expect(button(p.add)).toBeVisible();
        await openStock(page);
        await expectAuditTextFits(button(p.delivery));
        await expectAuditTextFits(button(p.stocktake));
        await expectAuditTextFits(button(p.toOrderFilter));
        await expect(button(`${t.navigation.inventory} ▸`)).toHaveCount(0);
        if (language === 'pl' && width >= 390)
          await page.screenshot({ path: `e2e/screenshots/HI-products-${width}.png` });
        await button(p.toOrderFilter).click();
        await expect(page.getByTestId('products-to-order')).toContainText(product.name);
        await expect(button(p.orderSend)).toBeVisible();
        await expect(button(p.stockCsv)).toHaveCount(0);
        await button(p.moreStockActions).click();
        await Promise.all([
          expect(page.getByTestId('products-stock-value')).toBeVisible(),
          expect(button(p.stockCsv)).toBeVisible(),
        ]);
        if (language === 'pl' && width >= 390)
          await page.screenshot({ path: `e2e/screenshots/HI-stock-${width}.png` });
        await backInShop(page);
        await backInShop(page);
        await expect(row).toHaveCount(1);
        await row.click();
        await Promise.all([
          expectAuditTextFits(button(fill(p.historyFor, { name: product.name }))),
          expectAuditTextFits(button(fill(p.restockFor, { name: product.name }))),
          expectAuditTextFits(button(fill(p.writeOffFor, { name: product.name }))),
          expect(page.getByRole('switch', { name: simpleShopWords[language].salon })).toBeChecked(),
        ]);
        await button(t.navigation.more).click();
        await expect(page.getByText(p.lowBadge, { exact: false }).first()).toBeVisible();
        const edit = button(fill(p.changeFor, { name: product.name }));
        await edit.click();
        await Promise.all([
          expect(page.getByLabel(p.name, { exact: true })).toHaveValue(product.name),
          expect(page.getByLabel(p.barcodeNew)).toHaveValue(product.barcode),
          expect(page.getByLabel(p.lowIn)).toHaveValue('3'),
        ]);
        await button(p.cancel).click();
        await expect(page.getByRole('textbox', { name: p.name, exact: true })).toHaveCount(0);
        await expect(button(p.importSettings)).toHaveCount(0);
        await button(t.shop.back).click();
        await openShopSettings(page);
        await expect(
          page.getByRole('heading', { name: t.businessMenu.shopSettings, exact: true }),
        ).toBeVisible();
        await openImport(page, language);
        await expect(page.getByRole('heading', { name: t.shop.base.title })).toBeVisible();
      });
      if (width <= 390)
        test('a specialist without manageShop has neither catalogue nor stock', async ({
          page,
        }) => {
          await installAuditSession(page, 'staff');
          const t = DICTIONARIES[language];
          await Promise.all([
            page.waitForResponse('**/v1/organizations/org/locations'),
            page.goto(app.url),
          ]);
          await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
          for (const name of [
            t.navigation.products,
            t.navigation.inventory,
            t.businessMenu.shopSettings,
          ]) {
            await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
          }
          await expect(page.getByRole('tab', { name: t.shop.open, exact: true })).toHaveCount(0);
        });
    });
  }
}
