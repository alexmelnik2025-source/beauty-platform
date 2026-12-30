import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { saleProductsWords } from '../../mobile-business/src/screens/saleProductsWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { saleSheet } from './sale-sheet';
import { visitCheckout } from './visit-checkout';

const url = useAuditPreview();
const date = '2026-12-15';
const path = auditBase + '/appointments/visit';
type Item = {
  id: string;
  name: string;
  priceGrosze: number;
  stockQuantity: number | null;
  barcode?: string;
  catalogProductId?: string;
  effectiveLowStockAt?: number;
};
const shelf: Item[] = [
  {
    id: 'comb',
    name: 'Grzebień kieszonkowy',
    priceGrosze: 2490,
    stockQuantity: 42,
    catalogProductId: 'card',
  },
  { id: 'oil', name: 'Olejek do brody', priceGrosze: 4490, stockQuantity: 30 },
  {
    id: 'paste',
    name: 'Pasta matowa',
    priceGrosze: 3995,
    stockQuantity: 34,
    barcode: '5901234123457',
  },
  { id: 'powder', name: 'Puder do włosów', priceGrosze: 3290, stockQuantity: 5 },
  { id: 'shampoo', name: 'Szampon do brody', priceGrosze: 4990, stockQuantity: null },
  { id: 'wax', name: 'Wosk do wąsów', priceGrosze: 2899, stockQuantity: 31 },
  { id: 'set', name: 'Zestaw do golenia', priceGrosze: 11900, stockQuantity: 2 },
  { id: 'gel', name: 'Żel do włosów', priceGrosze: 3490, stockQuantity: 0 },
];

async function openVisit(
  page: Page,
  items = shelf,
  reserved = [{ productId: 'oil', quantity: 4 }],
) {
  await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
  await installAuditSession(page, 'owner');
  const visit = {
    id: 'visit',
    version: 1,
    date,
    time: '11:00',
    start: date + 'T10:00:00Z',
    end: date + 'T11:20:00Z',
    durationMinutes: 80,
    status: 'completed',
    service: { id: 'cut', name: 'Włosy i broda', priceGrosze: 16000, durationMinutes: 80 },
    staff: { id: 'staff', displayName: 'Ilian' },
    customer: { id: 'ewa', name: 'Ewa' },
    priceGrosze: 16000,
    discountGrosze: 0,
    tipGrosze: 0,
    paidAt: null,
  };
  const stock = new Map(items.map((item) => [item.id, item.stockQuantity]));
  const sold: { id: string; productId: string; name: string; totalGrosze: number }[] = [];
  const writes: string[] = [];
  const cards: string[] = [];
  const note = (id: string) => {
    const item = items.find((x) => x.id === id)!;
    const left = stock.get(id);
    if (typeof left === 'number') stock.set(id, left - 1);
    sold.push({
      id: 'sale-' + sold.length,
      productId: id,
      name: item.name,
      totalGrosze: item.priceGrosze,
    });
  };
  note('paste');
  const sales = () => ({
    sales: sold.map((row) => ({
      ...row,
      quantity: 1,
      unitPriceGrosze: row.totalGrosze,
      saleStaffId: null,
      saleStaffName: 'Ilian',
      earnsProductCommission: true,
    })),
    totalGrosze: sold.reduce((sum, row) => sum + row.totalGrosze, 0),
    usedProductIds: [],
  });
  await page.route('**' + auditBase + '/**', (route) => {
    const request = route.request();
    const key = new URL(request.url());
    if (key.pathname === auditBase + '/products')
      return route.fulfill({
        json: {
          products: items.map((item) => ({
            active: true,
            barcode: null,
            catalogProductId: null,
            effectiveLowStockAt: null,
            ...item,
            stockQuantity: stock.get(item.id),
          })),
          reserved,
          sold30Days: [],
        },
      });
    if (key.pathname === path + '/products') {
      if (request.method() === 'POST') {
        const id = request.postDataJSON().productId as string;
        writes.push(id);
        note(id);
      }
      return route.fulfill({ json: sales() });
    }
    if (key.pathname === auditBase + '/shop/catalog/card') {
      cards.push(key.search);
      return route.fulfill({ json: { id: 'card', photoId: 'photo' } });
    }
    const replies: Record<string, unknown> = {
      [auditBase + '/calendar']: {
        from: date,
        location: { id: 'loc', timezone: 'Europe/Warsaw', currency: 'PLN' },
        staff: [],
        appointments: [visit],
      },
      [auditBase + '/waitlist']: { items: [] },
      [path]: visit,
      [path + '/photos']: { items: [] },
      [path + '/reservations']: { reservations: [], toHandGrosze: 0 },
      [path + '/coupons']: { tier: null, applied: [], available: [] },
      [path + '/gift-voucher-payments']: { payments: [], totalGrosze: 0 },
    };
    return key.pathname in replies
      ? route.fulfill({ json: replies[key.pathname] })
      : route.fallback();
  });
  await page.route('**/v1/public/photos/photo', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path fill="#a63" d="M0 0h9v9H0z"/></svg>',
    }),
  );
  await page.goto(url());
  await page.getByRole('button', { name: /Ewa · Włosy i broda/ }).click();
  return { writes, cards };
}

const shot = async (page: Page, name: string) => {
  const dir = process.env.SALE_SHOTS;
  if (!dir) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${dir}/${name}.png` });
};

test.describe('Russian, 390 px', () => {
  test.use({ locale: 'ru-RU', viewport: { width: 390, height: 844 }, isMobile: true });

  test('one button opens the search and one tap adds one piece', async ({ page }) => {
    const { writes, cards } = await openVisit(page);
    const t = DICTIONARIES.ru;
    const words = saleProductsWords.ru;
    const picker = saleSheet(page, 'ru');
    const section = page.getByTestId('visit-products');
    await visitCheckout(page, 'ru').openProducts();
    await expect(section.getByText('Pasta matowa', { exact: true })).toBeVisible();
    // The long list and the separate barcode field are gone.
    await expect(section.getByRole('button', { name: /Olejek/ })).toHaveCount(0);
    await expect(section.getByRole('textbox')).toHaveCount(0);
    await picker.open.scrollIntoViewIfNeeded();
    await shot(page, '1-visit');

    await picker.open.click();
    await expect(picker.sheet.getByRole('button', { name: /^Добавить товар/ })).toHaveCount(8);
    // Only the product with a catalogue card asks for its picture.
    expect(cards).toHaveLength(1);
    await expect(picker.sheet.getByText('осталось', { exact: false })).toHaveText([
      'осталось 2 шт.',
    ]);
    await expect(picker.product('Żel do włosów')).toBeDisabled();
    await expect(picker.product('Żel do włosów')).toContainText(words.none);
    await expect(picker.product('Pasta matowa')).not.toContainText('добавлено');
    await shot(page, '2-sheet');

    // Several products in a row, without opening the sheet again.
    await picker.product('Olejek do brody').click();
    await expect(picker.product('Olejek do brody')).toContainText('добавлено: 1');
    await picker.product('Zestaw do golenia').click();
    await expect(picker.product('Zestaw do golenia')).toContainText('осталось 1 шт.');
    await picker.product('Zestaw do golenia').click();
    await expect(picker.product('Zestaw do golenia')).toBeDisabled();
    await expect(picker.product('Zestaw do golenia')).toContainText(words.none);
    await shot(page, '3-added');

    await picker.search.fill('пусто');
    await expect(picker.sheet.getByRole('status')).toHaveText(t.products.searchNone);
    await picker.search.fill('bro');
    await expect(picker.sheet.getByRole('button', { name: /^Добавить товар/ })).toHaveCount(2);
    await shot(page, '4-search');
    // A scanner types the code and presses Enter.
    await picker.search.fill('5901234 123457');
    await expect(picker.sheet.getByRole('button', { name: /^Добавить товар/ })).toHaveCount(1);
    await picker.search.press('Enter');
    await expect(picker.search).toHaveValue('');
    await expect(picker.product('Pasta matowa')).toContainText('добавлено: 1');
    expect(writes).toEqual(['oil', 'set', 'set', 'paste']);

    // The dimmed visit behind closes the sheet too.
    await page.mouse.click(195, 40);
    await expect(picker.sheet).toHaveCount(0);
    await expect(section.getByText('Olejek do brody', { exact: true })).toBeVisible();
  });

  test('the checkout uses the same button and counts what was added', async ({ page }) => {
    await openVisit(page);
    const t = DICTIONARIES.ru;
    const picker = saleSheet(page, 'ru');
    await page.getByRole('button', { name: t.checkout.settle, exact: true }).click();
    await page.getByRole('button', { name: t.checkout.add, exact: true }).click();
    await picker.open.scrollIntoViewIfNeeded();
    await shot(page, '5-checkout');
    await picker.open.click();
    await picker.product('Wosk do wąsów').click();
    await expect(picker.product('Wosk do wąsów')).toContainText('добавлено: 1');
    await shot(page, '6-checkout-sheet');
    await picker.close.click();
    await expect(page.getByRole('button', { name: /228,94.*/ })).toBeVisible();
  });

  test('pieces put aside for clients are not sold, and a refused sale shows what is left', async ({
    page,
  }) => {
    const { writes } = await openVisit(page, shelf, [
      { productId: 'powder', quantity: 5 },
      { productId: 'wax', quantity: 29 },
    ]);
    const picker = saleSheet(page, 'ru');
    await visitCheckout(page, 'ru').openProducts();
    await picker.open.click();
    const powder = picker.product('Puder do włosów');
    await expect(powder).toBeDisabled();
    await expect(powder).toContainText(saleProductsWords.ru.held);
    await expect(picker.product('Wosk do wąsów')).toContainText('осталось 2 шт.');
    await shot(page, '7-held');

    // Another till took the last pieces after the list was read.
    await page.route(
      '**' + path + '/products',
      (route) =>
        route.fulfill({ status: 409, json: { error: { code: 'OUT_OF_STOCK', message: 'gone' } } }),
      { times: 1 },
    );
    const reload = page.waitForRequest('**' + auditBase + '/products');
    await picker.product('Zestaw do golenia').click();
    await expect(picker.sheet.getByRole('alert')).toHaveText(DICTIONARIES.ru.products.outOfStock);
    await reload;
    expect(writes).toEqual([]);
  });

  test('hundreds of products open and filter without drawing or requesting them all', async ({
    page,
  }) => {
    const many = Array.from({ length: 600 }, (_, i) => ({
      id: 'p' + i,
      name: 'Produkt ' + String(i).padStart(3, '0'),
      priceGrosze: 1000 + i,
      stockQuantity: 9,
      catalogProductId: 'card-' + i,
    }));
    const { cards } = await openVisit(page, [...shelf, ...many]);
    const picker = saleSheet(page, 'ru');
    await visitCheckout(page, 'ru').openProducts();
    await picker.open.click();
    await expect(picker.product('Olejek do brody')).toBeVisible();
    await page.waitForTimeout(500);
    expect(await picker.sheet.getByRole('button').count()).toBeLessThan(120);
    expect(cards.length).toBeLessThan(120);
    await picker.search.fill('produkt 599');
    await expect(picker.product('Produkt 599')).toBeVisible();
    await expect(picker.sheet.getByRole('button', { name: /^Добавить товар/ })).toHaveCount(1);
  });
});

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  test.describe(locale + ' 320 px at 200%', () => {
    test.use({ locale, viewport: { width: 320, height: 700 }, isMobile: true });
    test('the button and the sheet fit', async ({ page }) => {
      await openVisit(page, shelf, [{ productId: 'powder', quantity: 5 }]);
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      const picker = saleSheet(page, locale);
      await visitCheckout(page, locale).openProducts();
      await expectAuditTextFits(picker.open);
      await picker.open.click();
      await expect(picker.product('Grzebień kieszonkowy')).toBeVisible();
      for (const item of shelf) {
        const row = picker.product(item.name);
        await row.scrollIntoViewIfNeeded();
        await expectAuditTextFits(row);
        const box = (await row.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x + box.width).toBeLessThanOrEqual(320);
      }
      const close = (await picker.close.boundingBox())!;
      expect(Math.min(close.width, close.height)).toBeGreaterThanOrEqual(44);
      await shot(page, '8-large-' + locale);
    });
  });
}
