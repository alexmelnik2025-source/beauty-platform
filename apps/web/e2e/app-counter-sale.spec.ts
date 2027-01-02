import { expect, test, type Locator, type Page } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { counterSaleWords } from '../../mobile-business/src/screens/counterSaleWords';
import { saleProductsWords } from '../../mobile-business/src/screens/saleProductsWords';
import { expectAuditTextFits, useAuditPreview } from './audit-business';
import { counterSalon, NAMES } from './counter-sale-fixture';

/** Products sold without a visit: the owner's sale and the sale of a specialist. */
const url = useAuditPreview();
const w = counterSaleWords.pl;
const names = NAMES.pl;
const money = (zloty: number) => `${zloty}\u00a0zł`;
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const add = (page: Page, name: string) => button(page, fill(w.more, { name }));
const next = (page: Page, n: number, zloty: number) =>
  button(page, fill(w.next, { n: String(n), amount: money(zloty) }));
const sell = (page: Page, zloty: number) => button(page, fill(w.sell, { amount: money(zloty) }));
const row = (page: Page, name: string) =>
  page.getByTestId('counter-product').filter({ hasText: name });

/** Everything fits the width, can be tapped, and the main button stays at the bottom. */
async function checkScreen(page: Page, action?: Locator) {
  const screen = page.locator('#root');
  await expect(screen).not.toContainText(/undefined|NaN|\{/);
  await expectAuditTextFits(screen);
  const { width, height } = page.viewportSize()!;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
  for (const control of await screen.getByRole('button').all()) {
    const box = (await control.boundingBox())!;
    const name = await control.innerText();
    expect(Math.min(box.width, box.height), name).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width, name).toBeLessThanOrEqual(width);
  }
  if (!action) return;
  await expect(action).toBeInViewport({ ratio: 1 });
  expect((await action.boundingBox())!.y).toBeGreaterThan(height * 0.75);
}

async function openShop(page: Page) {
  await page.goto(url());
  await page.getByRole('tab', { name: 'Sklep', exact: true }).click();
  await button(page, 'Sprzedaj').click();
  await expect(page.getByRole('heading', { name: w.title, exact: true })).toBeVisible();
}

async function openStaffShop(page: Page) {
  await page.goto(url());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  await button(page, pl.shop.open).click();
  await expect(page.getByRole('heading', { name: pl.shop.title, exact: true })).toBeVisible();
}

async function openVisit(page: Page) {
  await page.goto(url());
  await page
    .getByRole('button', { name: /Adam · Strzyżenie( · .+)?$/ })
    .first()
    .press('Enter');
  await expect(page.getByRole('heading', { name: '14:00–14:30' })).toBeVisible();
}

for (const width of [320, 390]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });

    test('the owner sells over the counter and takes the sale back', async ({ page }) => {
      const salon = await counterSalon(page, 'owner');
      await openShop(page);
      await expect(row(page, names.shampoo)).toContainText(`${money(90)} · jest 6`);
      // Not more than the salon has.
      await add(page, names.oil).click();
      await expect(add(page, names.oil)).toBeDisabled();
      await button(page, fill(w.less, { name: names.oil })).click();
      const search = page.getByRole('textbox', { name: w.search });
      await search.fill('590002');
      await expect(page.getByTestId('counter-product')).toHaveCount(1);
      await add(page, names.paste).click();
      await add(page, names.paste).click();
      await search.fill('');
      await add(page, names.shampoo).click();
      await checkScreen(page, next(page, 3, 330));
      await next(page, 3, 330).click();

      await expect(page.getByRole('heading', { name: w.payment, exact: true })).toBeVisible();
      await expect(page.getByText(`${names.paste} × 2`)).toBeVisible();
      await expect(button(page, w.salon)).toHaveAttribute('aria-pressed', 'true');
      await expect(button(page, 'Jan')).toHaveCount(0);
      await expect(sell(page, 330)).toBeDisabled();
      await button(page, 'Ola').click();
      await button(page, 'Karta').click();
      await checkScreen(page, sell(page, 330));
      await sell(page, 330).click();

      await expect(page.getByText(fill(w.done, { amount: money(330) }))).toBeVisible();
      await expect(page.getByText('3 produkty · karta · Ola')).toBeVisible();
      await expect(page.getByText('zostało 2')).toBeVisible();
      await expect(page.getByText('zostało 5')).toBeVisible();
      await checkScreen(page);
      expect(salon.sales).toHaveLength(1);
      expect(salon.sales[0]!.key).toMatch(/^sale-/);
      expect(salon.sales[0]!.body).toEqual({
        items: [
          { productId: 'paste', quantity: 2, unitPriceGrosze: 12000, available: 4 },
          { productId: 'shampoo', quantity: 1, unitPriceGrosze: 9000, available: 6 },
        ],
        paymentMethod: 'card',
        saleStaffId: 'ola',
      });

      await button(page, w.cancel).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText(w.cancelText);
      await dialog.getByRole('button', { name: w.keep }).click();
      expect(salon.undone).toEqual([]);
      await button(page, w.cancel).click();
      await dialog.getByRole('button', { name: w.cancel }).click();
      await expect(page.getByText(w.cancelled, { exact: true })).toBeVisible();
      expect(salon.undone).toEqual(['sale']);
      await button(page, w.again).click();
      await expect(row(page, names.paste)).toContainText('jest 4');
    });

    test('N102 pays by gift voucher and BLIK, then cancels the sale', async ({ page }) => {
      const salon = await counterSalon(page, 'owner');
      await page.route('**/counter-sales/gift-voucher-balance/ABCD2345', (route) =>
        route.fulfill({ json: { balanceGrosze: 6000, status: 'active', validUntil: null } }),
      );
      await openShop(page);
      await add(page, names.shampoo).click();
      await next(page, 1, 90).click();
      await button(page, pl.checkout.voucher).click();
      await page.getByRole('textbox', { name: pl.checkout.code }).fill('abcd-2345');
      const topUp = fill(pl.checkout.topUp, { amount: money(30) });
      await expect(page.getByTestId('voucher-balance')).toContainText(topUp);
      await expect(sell(page, 90)).toBeDisabled();
      await button(page, topUp + ': BLIK').click();
      await checkScreen(page, sell(page, 90));
      await sell(page, 90).click();
      await expect(page.getByText(fill(w.done, { amount: money(90) }))).toBeVisible();
      await expect(page.getByText(money(60), { exact: true })).toBeVisible();
      await expect(page.getByText(money(30), { exact: true })).toBeVisible();
      expect(salon.sales[0]?.body).toMatchObject({
        paymentMethod: 'voucher',
        voucherCode: 'ABCD2345',
        voucherGrosze: 6000,
        restMethod: 'blik',
      });
      await button(page, w.cancel).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText(fill(pl.vouchers.undoAsk, { amount: money(60) }));
      await dialog.getByRole('button', { name: w.cancel }).click();
      await expect(page.getByText(w.cancelled, { exact: true })).toBeVisible();
      expect(salon.undone).toEqual(['sale']);
    });

    test('a changed price or stock sells nothing and keeps the choice', async ({ page }) => {
      const salon = await counterSalon(page, 'owner');
      salon.refusals.push({
        code: 'PRICE_CHANGED',
        change: () => {
          salon.products[1]!.priceGrosze = 12500;
          salon.products[1]!.available = 1;
        },
      });
      await openShop(page);
      await add(page, names.paste).click();
      await add(page, names.paste).click();
      await next(page, 2, 240).click();
      await button(page, 'BLIK').click();
      await sell(page, 240).click();
      await expect(page.getByText(w.changed)).toBeVisible();
      await checkScreen(page, next(page, 1, 125));
      await next(page, 1, 125).click();
      await expect(button(page, 'BLIK')).toHaveAttribute('aria-pressed', 'true');
      await sell(page, 125).click();
      await expect(page.getByText(fill(w.done, { amount: money(125) }))).toBeVisible();
      expect(salon.sales[1]!.key).not.toBe(salon.sales[0]!.key);
    });

    test('a sale without an answer is repeated with the same key', async ({ page }) => {
      const salon = await counterSalon(page, 'owner');
      salon.refusals.push('offline');
      await openShop(page);
      await add(page, names.paste).click();
      await next(page, 1, 120).click();
      await button(page, 'Gotówka').click();
      await sell(page, 120).click();
      await expect(page.getByRole('heading', { name: w.unconfirmedTitle })).toBeVisible();
      // Leaving does not lose it: the next sale starts with this question.
      await button(page, w.back).click();
      await button(page, 'Sprzedaj').click();
      await button(page, w.repeat).click();
      await expect(page.getByText(fill(w.done, { amount: money(120) }))).toBeVisible();
      expect(salon.sales).toHaveLength(2);
      expect(salon.sales[1]).toEqual(salon.sales[0]);
    });

    test('a specialist looks at the shop and sells to the street', async ({ page }) => {
      const salon = await counterSalon(page, 'staff');
      await openStaffShop(page);
      await expect(row(page, names.shampoo)).toContainText(`${money(90)} · jest 6`);
      await expect(page.getByTestId('counter-product').getByRole('button')).toHaveCount(0);
      await checkScreen(page);
      await button(page, w.title).click();
      await add(page, names.paste).click();
      await next(page, 1, 120).click();
      await expect(page.getByRole('heading', { name: w.buyerTitle })).toBeVisible();
      await expect(button(page, 'Adam · 14:00 · Strzyżenie')).toBeVisible();
      // Searching all clients needs the right to see their list.
      await expect(page.getByRole('textbox', { name: w.find })).toHaveCount(0);
      await checkScreen(page);
      await button(page, `${w.street} · ${w.streetHint}`).click();
      await expect(page.getByText(w.salonSale)).toBeVisible();
      await expect(page.getByText(w.noCommission)).toBeVisible();
      await expect(page.getByText(w.seller, { exact: true })).toHaveCount(0);
      await button(page, 'Gotówka').click();
      await checkScreen(page, sell(page, 120));
      await sell(page, 120).click();
      await expect(page.getByText('1 produkt · gotówka · salon')).toBeVisible();
      expect(salon.sales[0]!.body).toEqual({
        items: [{ productId: 'paste', quantity: 1, unitPriceGrosze: 12000, available: 4 }],
        paymentMethod: 'cash',
      });
    });

    test('the client of a paid visit pays for the product apart', async ({ page }) => {
      const salon = await counterSalon(page, 'staff', { visitPaid: true });
      await openVisit(page);
      await expect(page.getByTestId('bought-before')).toContainText(names.paste);
      await expect(page.getByTestId('bought-before')).toContainText('12 listopada');
      await button(page, w.sellProduct).click();
      await add(page, names.paste).click();
      await next(page, 1, 120).click();
      await expect(page.getByText(w.credited)).toBeVisible();
      await expect(button(page, w.onBill)).toHaveCount(0);
      await button(page, 'BLIK').click();
      await checkScreen(page, sell(page, 120));
      await sell(page, 120).click();
      await expect(page.getByText('1 produkt · BLIK · Anna')).toBeVisible();
      expect(salon.sales[0]!.body).toMatchObject({ paymentMethod: 'blik', appointmentId: 'visit' });
      await button(page, w.ready).click();
      await expect(page.getByRole('heading', { name: '14:00–14:30' })).toBeVisible();
    });

    test('products of an unpaid visit go on its bill', async ({ page }) => {
      const salon = await counterSalon(page, 'staff');
      await openVisit(page);
      // The separate sale with its own payment is only for a visit that is already paid.
      await expect(button(page, w.sellProduct)).toHaveCount(0);
      await button(page, saleProductsWords.pl.sale).click();
      await add(page, names.paste).click();
      await button(page, fill(saleProductsWords.pl.addSum, { amount: money(120) })).click();
      await expect(page.getByTestId('bill-sale')).toContainText(names.paste);
      await expect(page.getByTestId('bill-sale')).toContainText('Anna');
      await expect(button(page, `${pl.checkout.settle} · ${money(200)}`)).toBeEnabled();
      expect(salon.atVisit).toEqual([{ productId: 'paste', quantity: 1 }]);
      expect(salon.sales).toEqual([]);
      await page.getByTestId('bill-sale').getByRole('button').first().click();
      await button(page, fill(pl.products.removeSaleFor, { name: names.paste })).click();
      await expect(page.getByTestId('bill-sale')).toHaveCount(0);
      await expect(button(page, `${pl.checkout.settle} · ${money(80)}`)).toBeEnabled();
      expect(salon.undone).toEqual(['visit-0']);
    });

    test('the shop adds products to the bill of a client of today', async ({ page }) => {
      const salon = await counterSalon(page, 'staff');
      await openStaffShop(page);
      await button(page, w.title).click();
      await add(page, names.paste).click();
      await next(page, 1, 120).click();
      await button(page, 'Adam · 14:00 · Strzyżenie').click();
      await expect(button(page, w.onBill)).toHaveAttribute('aria-pressed', 'true');
      const save = button(page, fill(w.addToBill, { amount: money(120) }));
      await checkScreen(page, save);
      await save.click();
      await expect(page.getByText(fill(w.added, { amount: money(120) }))).toBeVisible();
      expect(salon.sales[0]!.body).toMatchObject({ paymentMethod: null, appointmentId: 'visit' });
      await button(page, w.cancel).click();
      await page.getByRole('dialog').getByRole('button', { name: w.cancel }).click();
      await expect(page.getByText(w.cancelled, { exact: true })).toBeVisible();
      expect(salon.undone).toEqual(['line-0']);
    });

    test('a client from the list gets the product, and nobody the percent', async ({ page }) => {
      const salon = await counterSalon(page, 'staff', { permissions: { frontDesk: true } });
      await openStaffShop(page);
      await button(page, w.title).click();
      await add(page, names.paste).click();
      await next(page, 1, 120).click();
      await page.getByRole('textbox', { name: w.find }).fill('Ewa');
      await button(page, 'Ewa Nowak').click();
      await expect(page.getByText(fill(w.keptOnly, { name: 'Ewa Nowak' }))).toBeVisible();
      await button(page, 'Karta').click();
      await sell(page, 120).click();
      await expect(page.getByText('1 produkt · karta · salon')).toBeVisible();
      expect(salon.sales[0]!.body).toMatchObject({ customerId: 'ewa' });
    });
  });
}
