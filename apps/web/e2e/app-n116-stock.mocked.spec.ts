import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { counterSaleWords } from '../../mobile-business/src/screens/counterSaleWords';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { auditBase, expectAuditTextFits, useAuditPreview } from './audit-business';
import { counterSalon } from './counter-sale-fixture';
import { backInShop, openStock } from './shop-screens';

const url = useAuditPreview();

async function ownerStock(page: Page) {
  const { products, sales } = await counterSalon(page, 'owner');
  const item = products.find((product) => product.id === 'shampoo')!;
  // No reservations here, so the counter and catalogue share one balance.
  const catalogue = () =>
    products.map((product) => ({
      ...product,
      active: true,
      inSalonShop: true,
      supplier: null,
      lowStock: false,
      stockQuantity: product.available,
    }));
  const base = '**' + auditBase + '/products';
  await page.route(base, (route) =>
    route.fulfill({ json: { products: catalogue(), sold30Days: [], reserved: [] } }),
  );
  await page.route(base + '/delivery', (route) => {
    const { items } = route.request().postDataJSON();
    expect(items).toEqual([{ productId: item.id, quantity: 5 }]);
    item.available += items[0].quantity;
    return route.fulfill({ json: { list: catalogue(), pieces: 5, products: 1 } });
  });
  await page.route(base + '/' + item.id + '/write-off', (route) => {
    const body = route.request().postDataJSON();
    expect(body).toEqual({ quantity: 1, note: 'Tester' });
    item.available -= body.quantity;
    return route.fulfill({ json: catalogue().find((product) => product.id === item.id) });
  });
  await page.route(base + '/stocktake', (route) => {
    const { counts } = route.request().postDataJSON();
    expect(counts).toEqual([{ productId: item.id, quantity: 5, expectedQuantity: 8 }]);
    const missingPieces = item.available - counts[0].quantity;
    item.available = counts[0].quantity;
    return route.fulfill({
      json: { products: catalogue(), changed: 1, extraPieces: 0, missingPieces },
    });
  });
  return { item, sales };
}

for (const locale of ['pl', 'de'] as const) {
  for (const width of [320, 390]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test.describe(`${locale} ${width}px ${colorScheme}`, () => {
        test.use({ locale, viewport: { width, height: 844 }, isMobile: true, colorScheme });
        test('owner reconciles stock after delivery, counter sale, write-off and stocktake', async ({
          page,
        }) => {
          const { item, sales } = await ownerStock(page);
          const t = DICTIONARIES[locale];
          const p = t.products;
          const w = counterSaleWords[locale];
          const label = (template: string) => fill(template, { name: item.name });
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          const balance = async (quantity: number) => {
            await expect(button(item.name)).toContainText(
              fill(t.shop.pieces, { n: String(quantity) }),
            );
            expect(item.available).toBe(quantity);
            await expectAuditTextFits(button(item.name));
          };
          const leaveStock = async () => {
            await backInShop(page);
            await backInShop(page);
          };

          await page.goto(url());
          await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
          await balance(6);
          await openStock(page);
          await button(p.delivery).click();
          await page.getByLabel(label(p.deliveryCame)).fill('5');
          await expectAuditTextFits(page.getByTestId('delivery'));
          await button(fill(p.deliverySave, { n: '5' })).click();
          await expect(page.getByTestId('delivery-done')).toHaveText(
            fill(p.deliveryDone, { pieces: '5', products: '1' }),
          );
          await leaveStock();
          await balance(11);

          await button(simpleShopWords[locale].sell).click();
          const add = button(label(w.more));
          await add.click();
          await add.click();
          const amount = '180\u00a0zł';
          await button(fill(w.next, { n: '2', amount })).click();
          await button('BLIK').click();
          const sell = button(fill(w.sell, { amount }));
          await expectAuditTextFits(sell);
          await sell.click();
          await expect(
            page.getByText(fill(w.remaining, { n: '9' }), { exact: true }),
          ).toBeVisible();
          expect(sales).toHaveLength(1);
          expect(sales[0]!.body).toMatchObject({
            paymentMethod: 'blik',
            items: [{ productId: item.id, quantity: 2, unitPriceGrosze: 9000, available: 11 }],
          });
          await button(w.ready).click();
          await balance(9);

          await button(item.name).click();
          await button(label(p.writeOffFor)).click();
          await page.getByRole('textbox', { name: label(p.writeOffFor) }).fill('1');
          await page.getByLabel(p.writeOffNote).fill('Tester');
          await expectAuditTextFits(button(p.writeOffAdd));
          await button(p.writeOffAdd).click();
          await expect(button(p.writeOffAdd)).toBeHidden();
          await backInShop(page);
          await balance(8);

          await openStock(page);
          await button(p.stocktake).click();
          const count = page.getByLabel(label(p.stocktakeCount));
          await expect(count).toHaveValue('8');
          await count.fill('5');
          await expect(page.getByTestId('stocktake')).toContainText(
            fill(p.stocktakeMissing, { n: '3' }),
          );
          await expectAuditTextFits(page.getByTestId('stocktake'));
          await button(p.stocktakeSave).click();
          await expect(page.getByTestId('stocktake-done')).toHaveText(
            fill(p.stocktakeDone, { changed: '1', missing: '3', extra: '0' }),
          );
          await leaveStock();
          await balance(5);
        });
      });
    }
  }
}
