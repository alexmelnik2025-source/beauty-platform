import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { stockWords } from '../../shared/shopStockWords';
import type { ShopStock } from '../../shared/shopStock';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const t = DICTIONARIES.pl;
const w = stockWords.pl;
test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

test('Mój sklep assigns a batch and applies a sale price at 130% without background stock requests', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  let stock: ShopStock = {
    version: 'v1',
    priceGrosze: 2500,
    compareAtPriceGrosze: null,
    stockQuantity: 3,
    pending: 3,
    free: 2,
    held: 1,
    lots: [],
    canAssign: true,
  };
  const writes: unknown[] = [];
  let reads = 0;
  await page.route('**' + auditBase + '/products', (route) =>
    route.fulfill({
      json: {
        products: [
          {
            id: 'mask',
            name: 'Mask A27',
            priceGrosze: stock.priceGrosze,
            stockQuantity: 3,
            active: true,
            inSalonShop: true,
            inMarketplace: true,
            catalogProductId: 'card',
            purchasePriceGrosze: 1345,
            barcode: null,
            lowStockAt: null,
            lowStock: false,
            supplier: null,
          },
        ],
        sold30Days: [],
        reserved: [],
      },
    }),
  );
  await page.route('**' + auditBase + '/shop/catalog/card', (route) =>
    route.fulfill({ json: { id: 'card', name: 'Mask A27', photoId: null } }),
  );
  await page.route('**' + auditBase + '/shop/stock/products/mask', (route) => {
    if (route.request().method() === 'PATCH') {
      const change = route.request().postDataJSON();
      writes.push(change);
      stock =
        change.action === 'add'
          ? {
              ...stock,
              version: 'v2',
              pending: 1,
              lots: [{ ...change, id: 'lot', held: 0, status: 'unchecked' }],
            }
          : change.action === 'label'
            ? {
                ...stock,
                version: 'v3',
                lots: stock.lots.map((lot) => ({
                  ...lot,
                  expiresOn: change.expiresOn,
                  paoMonths: change.paoMonths,
                })),
              }
            : {
                ...stock,
                version: 'v4',
                priceGrosze: change.priceGrosze,
                compareAtPriceGrosze: 2500,
              };
    } else reads++;
    return route.fulfill({ json: stock });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  await page.goto(preview());
  await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
  await scaleAuditText(page, page.getByRole('heading', { name: t.shop.title }));
  await button('Mask A27').click();
  await button(t.navigation.more).click();
  await expectAuditTextFits(button(w.title));
  expect(reads).toBe(0);
  await button(w.title).click();
  await expect(page.getByText(/Wolne 2 · Bez partii 3/)).toBeVisible();
  await button(w.add).click();
  await field(w.manufacturer).fill('Lab');
  await field(w.code).fill('L1');
  await field(w.paoMonths).fill('6');
  await field(w.quantity).fill('4');
  await button(t.products.save).click();
  await expect(page.getByText(/1–3/)).toBeVisible();
  expect(writes).toEqual([]);
  await field(w.quantity).fill('2');
  await button(t.products.save).click();
  await expectAuditTextFits(page.getByText(/LOT L1 · PAO 6M/));
  await button(w.editLabel + ' · L1').click();
  await expect(field(w.paoMonths)).toHaveValue('6');
  await field(w.paoMonths).fill('');
  await field(w.expiresOn).fill('2099-02-29');
  await button(t.products.save).click();
  await expect(page.getByText(w.invalid, { exact: false })).toBeVisible();
  expect(writes).toHaveLength(1);
  await field(w.expiresOn).fill('2099-02-28');
  await button(t.products.save).click();
  await expectAuditTextFits(page.getByText(/LOT L1 · 2099-02-28/));
  await button(w.promotion).click();
  await field(w.promotion).fill('19,99');
  await button(t.products.save).click();
  await expect(button('Mask A27')).toContainText('19,99');
  expect(writes).toEqual([
    {
      action: 'add',
      version: 'v1',
      manufacturer: 'Lab',
      code: 'L1',
      quantity: 2,
      paoMonths: 6,
      expiresOn: null,
    },
    { action: 'label', version: 'v2', lotId: 'lot', expiresOn: '2099-02-28', paoMonths: null },
    { action: 'promotion', version: 'v3', priceGrosze: 1999 },
  ]);
});
