import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());

for (const language of ['pl', 'en'] as const) {
  for (const width of [320, 390, 1280]) {
    test.describe(`${language}, ${width}px`, () => {
      test.use({ locale: language, viewport: { width, height: 844 }, isMobile: true });
      test('shop managers use one catalogue and open the same product from stock', async ({
        page,
      }) => {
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
        await page.goto(app.url);
        await menu.click();
        await button(t.navigation.products).click();
        const row = button(product.name);
        await expect(row).toHaveCount(1);
        const font = () =>
          row.getByText(product.name).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const original = await font();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        await expect.poll(font).toBeCloseTo(original * 1.3, 1);
        await expectAuditTextFits(row);
        await expect(row).toContainText(p.onSalonPage);
        await expect(row).toContainText(p.lowBadge);
        await expect(button(p.add)).toBeVisible();
        await expect(button(p.delivery)).toHaveCount(0);
        if (language === 'pl' && width >= 390)
          await page.screenshot({ path: `e2e/screenshots/HI-products-${width}.png` });
        await row.click();
        await expect(button(t.shop.hideFromSalon)).toBeVisible();
        await expect(button(fill(p.historyFor, { name: product.name }))).toHaveCount(0);

        await menu.click();
        await button(t.navigation.inventory).click();
        await expect(button(p.add)).toHaveCount(0);
        await expect(button(p.delivery)).toBeVisible();
        await expect(button(p.stocktake)).toBeVisible();
        await expect(page.getByTestId('products-to-order')).toContainText(product.name);
        await expect(page.getByTestId('products-stock-value')).toBeVisible();
        if (language === 'pl' && width >= 390)
          await page.screenshot({ path: `e2e/screenshots/HI-stock-${width}.png` });
        await row.click();
        await expect(button(fill(p.historyFor, { name: product.name }))).toBeVisible();
        await expect(button(fill(p.writeOffFor, { name: product.name }))).toBeVisible();
        const edit = button(fill(p.changeFor, { name: product.name }));
        await expect(edit).toHaveCount(0);
        await expect(button(t.shop.hideFromSalon)).toHaveCount(0);
        await expectAuditTextFits(button(p.editInProducts));
        await button(p.editInProducts).click();
        await expect(page.getByRole('heading', { name: t.navigation.products })).toBeVisible();
        await expect(button(t.shop.hideFromSalon)).toBeVisible();
        await edit.click();
        await expect(page.getByLabel(p.name, { exact: true })).toHaveValue(product.name);
        await expect(page.getByLabel(p.barcodeNew)).toHaveValue(product.barcode);
        await expect(page.getByLabel(p.lowIn)).toHaveValue('3');
        await button(t.shop.back).click();
        await expect(page.getByRole('textbox', { name: p.name, exact: true })).toHaveCount(0);
        await button(p.importSettings).click();
        await expect(
          page.getByRole('heading', { name: t.businessMenu.shopSettings }),
        ).toBeVisible();
        await expect(page.getByRole('heading', { name: t.shop.base.title })).toBeVisible();
      });
      if (width <= 390)
        test('a specialist without manageShop has neither catalogue nor stock', async ({
          page,
        }) => {
          await installAuditSession(page, 'staff');
          const t = DICTIONARIES[language];
          await page.goto(app.url);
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
