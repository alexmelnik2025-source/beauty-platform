import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { stockWorkWords } from '../../mobile-business/src/screens/stockWorkWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openStock } from './shop-screens';

const url = useAuditPreview();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const shots = process.env.STOCK_SHOTS;

async function shop(page: Page) {
  await installAuditSession(page, 'owner');
  const paste = {
    id: 'paste',
    name: 'Pasta matowa 100 ml',
    active: true,
    priceGrosze: 3995,
    stockQuantity: 39,
    lowStockAt: 10,
    effectiveLowStockAt: 10,
    lowStock: false,
    purchasePriceGrosze: 1800 as number | null,
    supplier: 'Dostawca A',
    barcode: null,
    inSalonShop: true,
    inMarketplace: true,
    catalogProductId: null,
  };
  const oil = {
    ...paste,
    id: 'oil',
    name: 'Olejek do brody',
    stockQuantity: 3,
    lowStock: true,
    supplier: 'Dostawca B',
  };
  const inWork = { paste: 1 };
  const uses: { id: string; staffName: string | null; quantity: number; cancelled: boolean }[] = [];
  const sent: { body: unknown; key: string | undefined }[] = [];
  const base = '**' + auditBase + '/products';
  const people = [
    ['anna', 'Anna'],
    ['ola', 'Ola'],
    ['old', 'Former'],
  ].map(([id, displayName]) => ({ id, displayName, active: id !== 'old' }));
  await page.route('**' + auditBase + '/staff', (route) => route.fulfill({ json: people }));
  await page.route(base, (route) =>
    route.fulfill({
      json: {
        products: [paste, oil],
        sold30Days: [],
        inWork30Days: [{ productId: 'paste', quantity: inWork.paste }],
        reserved: [{ productId: 'paste', quantity: 6 }],
      },
    }),
  );
  const use = (row: (typeof uses)[number]) => ({ id: row.id, quantity: row.quantity });
  await page.route(base + '/paste/internal-use', async (route) => {
    const body = route.request().postDataJSON();
    sent.push({ body, key: route.request().headers()['idempotency-key'] });
    const row = {
      id: 'use-' + sent.length,
      staffName: people.find((x) => x.id === body.staffId)?.displayName ?? null,
      quantity: body.quantity,
      cancelled: false,
    };
    uses.unshift(row);
    paste.stockQuantity -= body.quantity;
    inWork.paste += body.quantity;
    await route.fulfill({ json: { use: use(row), product: paste } });
  });
  await page.route(base + '/internal-use/*/cancel', async (route) => {
    const row = uses.find((x) => route.request().url().includes(x.id))!;
    row.cancelled = true;
    paste.stockQuantity += row.quantity;
    inWork.paste -= row.quantity;
    await route.fulfill({ json: { use: use(row), product: paste } });
  });
  await page.route(base + '/paste/stock-history', (route) =>
    route.fulfill({
      json: {
        movements: [
          ...uses.map((x) => ({
            id: x.id,
            kind: 'internal_use',
            change: -x.quantity,
            quantityAfter: 39 - x.quantity,
            at: '2027-01-02T10:00:00.000Z',
            date: '2027-01-02',
            time: '11:00',
            byName: 'Anna',
            note: null,
            internalUse: { id: x.id, staffName: x.staffName, cancelled: x.cancelled },
          })),
          {
            id: 'sale',
            kind: 'sale',
            change: -1,
            quantityAfter: 39,
            at: '2027-01-01T12:20:00.000Z',
            date: '2027-01-01',
            time: '13:20',
            byName: 'Ola',
            note: null,
          },
        ],
      },
    }),
  );
  return { paste, oil, sent };
}

for (const [locale, width, colorScheme] of [
  ['pl', 390, 'light'],
  ['de', 320, 'dark'],
  ['el', 320, 'light'],
] as const)
  test.describe(`${locale} ${width}px ${colorScheme}`, () => {
    test.use({ locale, viewport: { width, height: 844 }, isMobile: true, colorScheme });
    const t = DICTIONARIES[locale];
    const w = stockWorkWords[locale];
    const give = `${w.give} — Pasta matowa 100 ml`;
    const shot = (page: Page, name: string) =>
      shots && locale !== 'el'
        ? page.screenshot({ path: `${shots}/n71-${name}-${locale}.png` })
        : undefined;
    const tile = (page: Page, label: string, n: string) =>
      expect(
        page.getByTestId('stock-tiles').getByLabel(new RegExp(`^${label}(,.*)?, ${n}$`)),
      ).toBeVisible();

    test('a piece goes to work for a person and can be taken back', async ({ page }) => {
      await page.clock.setFixedTime(new Date('2027-01-02T10:00:00Z'));
      const { sent } = await shop(page);
      await page.goto(url());
      await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
      await button(page, 'Pasta matowa 100 ml').click();
      // 39 on the shelf, 6 of them promised to clients.
      await tile(page, w.toSell, '33');
      await tile(page, w.aside, '6');
      await tile(page, w.work, '1');
      await expect(page.getByTestId('recent-moves')).toContainText('Ola');
      await expect(page.getByTestId('product-supplier')).toContainText('Dostawca A');
      await expectAuditTextFits(page.getByTestId('products'));
      await shot(page, 'product');

      await button(page, give).click();
      const form = page.getByTestId('internal-use');
      await expect(form).toContainText(fill(w.onShelf, { n: '33' }));
      await expect(button(page, 'Former')).toHaveCount(0);
      await button(page, simpleShopWords[locale].moreStock).click();
      await button(page, 'Ola').click();
      await expect(form).toContainText('33 → 31');
      await expect(form).toContainText('1 → 3');
      await expect(page.getByTestId('internal-use-cost')).toContainText('36');
      await expectAuditTextFits(form);
      await shot(page, 'form');
      await button(page, w.confirm).click();
      await expect(form).toBeHidden();
      expect(sent).toEqual([
        { body: { quantity: 2, staffId: 'ola' }, key: expect.stringMatching(/^stock-/) },
      ]);
      await tile(page, w.toSell, '31');
      await tile(page, w.work, '3');

      await button(page, fill(t.products.historyFor, { name: 'Pasta matowa 100 ml' })).click();
      const history = page.getByTestId('stock-history');
      await expect(history).toContainText(`${w.forWhom}: Ola`);
      await history.getByRole('button', { name: new RegExp('^' + w.undo) }).click();
      await expect(history).toContainText(fill(w.undoAsk, { n: '2' }));
      await expectAuditTextFits(history);
      await button(page, w.undoYes).click();
      await tile(page, w.toSell, '33');
      await expect(history).toContainText(w.undone);
      await expect(history.getByRole('button')).toHaveCount(0);
    });

    test('the stock page says the numbers, what runs low and what can be done', async ({
      page,
    }) => {
      await shop(page);
      await page.goto(url());
      await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
      await openStock(page);
      await tile(page, w.toSell, '36');
      await expect(page.getByTestId('stock-low')).toContainText('Olejek do brody');
      await expectAuditTextFits(page.locator('body'));
      await shot(page, 'stock');
      await page.getByTestId('stock-low').click();
      await expect(page.getByTestId('products-to-order')).toContainText('Olejek do brody');
      await button(page, w.suppliers).click();
      await expect(page.getByTestId('stock-suppliers')).toContainText('Dostawca A · 1');
      await button(page, w.value).click();
      await expect(page.getByTestId('products-stock-value')).toHaveCount(1);
      await button(page, t.products.moreStockActions).click();
      await expect(page.getByTestId('products-stock-value')).toHaveCount(1);
    });
  });

test.describe('without a purchase price, and after a refusal', () => {
  test.use({ locale: 'pl', viewport: { width: 390, height: 844 }, isMobile: true });
  test('the cost says so; a refused piece stays on the shelf', async ({ page }) => {
    const { paste } = await shop(page);
    paste.purchasePriceGrosze = null;
    await page.route('**' + auditBase + '/products/paste/internal-use', (route) =>
      route.fulfill({ status: 409, json: { error: { code: 'PRODUCT_RESERVED', message: 'x' } } }),
    );
    const w = stockWorkWords.pl;
    await page.goto(url());
    await page.getByRole('tab', { name: DICTIONARIES.pl.shop.open, exact: true }).click();
    await button(page, 'Pasta matowa 100 ml').click();
    await button(page, `${w.give} — Pasta matowa 100 ml`).click();
    await expect(page.getByTestId('internal-use-cost')).toContainText(w.noCost);
    await button(page, w.confirm).click();
    await expect(page.getByRole('alert')).toHaveText(DICTIONARIES.pl.products.reserved);
    await expect(page.getByTestId('internal-use')).toBeVisible();
  });
});
