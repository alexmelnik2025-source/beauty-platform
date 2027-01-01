import { expect, test, type Locator } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { stockWords } from '../../shared/shopStockWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { backInShop, openStock } from './shop-screens';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test('stock quantities and suppliers at 200% with a reduced keyboard viewport', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const suppliers = ['Laboratorium Kosmetyczne Warszawa', 'B', 'C', 'D', 'E'];
  const products = suppliers.map((supplier, i) => ({
    id: String(i),
    name: i ? 'Produkt ' + i : 'Maska regenerująca',
    supplier,
    active: true,
    stockQuantity: 3,
    priceGrosze: 2500,
    lowStock: false,
    lowStockAt: null,
    barcode: null,
    purchasePriceGrosze: null,
    catalogProductId: null,
  }));
  await page.route('**' + auditBase + '/products', (r) =>
    r.fulfill({ json: { products, sold30Days: [], reserved: [] } }),
  );
  await page.route('**' + auditBase + '/shop/stock/products/0', (r) =>
    r.fulfill({
      json: {
        version: 'v1',
        priceGrosze: 2500,
        compareAtPriceGrosze: null,
        stockQuantity: 3,
        pending: 3,
        free: 2,
        held: 1,
        lots: [],
        canAssign: true,
      },
    }),
  );
  await page.goto(url());
  await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const sample = page.getByRole('heading', { name: pl.shop.title, exact: true });
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  async function enter(field: Locator, value: string) {
    await field.click();
    await page.setViewportSize({ width: 320, height: 380 });
    await field.fill(value);
    await expect(field).toBeFocused();
    await expect(field).toBeInViewport({ ratio: 1 });
    expect(
      await field.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.clientHeight >= 42),
    ).toBe(true);
    await page.setViewportSize({ width: 320, height: 740 });
  }
  const p = pl.products;
  await openStock(page);
  await button(p.stocktake).click();
  const count = page.getByTestId('stocktake');
  await enter(count.getByLabel('Na półce — Maska regenerująca'), '100000');
  await expectAuditTextFits(count);
  await count.getByRole('button', { name: p.stocktakeSave }).click({ trial: true });
  await button(p.stocktake).click();
  await button(p.delivery).click();
  const delivery = page.getByTestId('delivery');
  await delivery.getByTestId('delivery-suppliers').getByRole('button').click();
  await enter(page.getByPlaceholder(pl.salon.choiceSearchPlaceholder), 'Lab');
  const option = page.getByRole('radio', { name: suppliers[0] });
  await expectAuditTextFits(option);
  await option.click();
  await enter(delivery.getByLabel('Przyszło — Maska regenerująca'), '12345');
  await expectAuditTextFits(delivery);
  await delivery.getByRole('button', { name: /^Przyjmij dostawę/ }).click({ trial: true });
  await button(p.delivery).click();
  await backInShop(page);
  await backInShop(page);
  await button('Maska regenerująca').click();
  await button(pl.navigation.more).click();
  const w = stockWords.pl;
  await button(w.title).click();
  await expectAuditTextFits(button(w.add));
  await button(w.add).click();
  await enter(page.getByRole('textbox', { name: w.quantity, exact: true }), '2');
  await button(p.cancel).click();
});
