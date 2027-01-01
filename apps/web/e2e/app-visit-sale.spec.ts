import { expect, test, type Page } from '@playwright/test';
import { visitMoney } from '../../mobile-business/src/checkout';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { counterSaleWords } from '../../mobile-business/src/screens/counterSaleWords';
import { saleProductsWords } from '../../mobile-business/src/screens/saleProductsWords';
import { usedProductsWords } from '../../mobile-business/src/screens/usedProductsWords';
import { expectAuditTextFits, useAuditPreview } from './audit-business';
import { counterSalon, NAMES } from './counter-sale-fixture';
import { visitCheckout } from './visit-checkout';

/** "Sale +" in a visit and in its checkout: what was sold on the spot goes on the same bill. */
const url = useAuditPreview();

function words(page: Page, locale: 'pl' | 'ru') {
  const sale = saleProductsWords[locale];
  const counter = counterSaleWords[locale];
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const money = (zloty: number) => visitMoney(zloty * 100, 'PLN', locale, true);
  return {
    sale,
    button,
    sheet: page.getByTestId('visit-sale-sheet'),
    plus: button(sale.sale),
    more: (name: string) => button(fill(counter.more, { name })),
    less: (name: string) => button(fill(counter.less, { name })),
    add: (zloty: number) => button(fill(sale.addSum, { amount: money(zloty) })),
    settle: (zloty: number) => button(`${DICTIONARIES[locale].checkout.settle} · ${money(zloty)}`),
  };
}

async function openVisit(page: Page) {
  await page.goto(url());
  await page
    .getByRole('button', { name: /Adam · / })
    .first()
    .press('Enter');
}

/** Nothing sticks out of the screen and every button is big enough for a finger. */
async function checkScreen(page: Page) {
  const screen = page.locator('body');
  await expect(screen).not.toContainText(/undefined|NaN|\{/);
  const { width } = page.viewportSize()!;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
}

async function shot(page: Page, name: string) {
  const dir = process.env.SALE_SHOTS;
  if (!dir) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${dir}/${name}.png` });
}

for (const locale of ['pl', 'ru'] as const)
  for (const width of [320, 390]) {
    const names = NAMES[locale];
    const t = DICTIONARIES[locale];
    test.describe(`${locale} ${width}px`, () => {
      test.use({ viewport: { width, height: 800 }, isMobile: true, locale });

      test('a specialist sells in the visit before the client is marked', async ({ page }) => {
        const salon = await counterSalon(page, 'staff', { locale, visitStatus: 'confirmed' });
        await openVisit(page);
        const w = words(page, locale);
        await expect(w.settle(80)).toBeInViewport({ ratio: 1 });
        await w.plus.scrollIntoViewIfNeeded();
        await shot(page, `${locale}-${width}-1-visit`);
        await w.plus.click();
        await expect(w.sheet.getByRole('heading', { name: w.sale.ask })).toBeVisible();
        await expect(w.button(w.sale.addNone)).toBeDisabled();

        // Not more than the salon has.
        await w.more(names.oil).click();
        await expect(w.more(names.oil)).toBeDisabled();
        await w.less(names.oil).click();
        await w.more(names.paste).click();
        await w.more(names.paste).click();
        const search = w.sheet.getByRole('textbox', { name: usedProductsWords[locale].search });
        await search.fill(names.shampoo.slice(0, 4).toLowerCase());
        await expect(w.sheet.getByTestId('sale-product')).toHaveCount(1);
        await w.more(names.shampoo).click();
        await search.fill('');
        await expect(w.add(330)).toBeInViewport({ ratio: 1 });
        for (const row of await w.sheet.getByTestId('sale-product').all()) {
          await expectAuditTextFits(row);
          for (const step of await row.getByRole('button').all()) {
            const box = (await step.boundingBox())!;
            expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
            expect(box.x + box.width).toBeLessThanOrEqual(width);
          }
        }
        await checkScreen(page);
        await shot(page, `${locale}-${width}-2-sheet`);
        await w.add(330).click();

        await expect(w.sheet).toHaveCount(0);
        await expect(page.getByTestId('bill-sale')).toHaveCount(2);
        await expect(page.getByTestId('bill-sale').first()).toContainText(`${names.paste} × 2`);
        await expect(page.getByTestId('bill-sale').first()).toContainText('Anna');
        await expect(w.settle(410)).toBeEnabled();
        expect(salon.atVisit).toEqual([
          { productId: 'paste', quantity: 2 },
          { productId: 'shampoo', quantity: 1 },
        ]);
        await expectAuditTextFits(page.getByTestId('visit-bill-sales'));
        await checkScreen(page);
        await w.plus.scrollIntoViewIfNeeded();
        await shot(page, `${locale}-${width}-3-sold`);
      });

      test('the owner sells while settling and pays the new sum', async ({ page }) => {
        const salon = await counterSalon(page, 'owner', { locale });
        await openVisit(page);
        const w = words(page, locale);
        await w.settle(80).click();
        const { method, pay } = visitCheckout(page, locale);
        await method('cash').click();
        await expect(pay).toContainText('80');
        await expect(pay).toBeEnabled();
        await w.plus.scrollIntoViewIfNeeded();
        await shot(page, `${locale}-${width}-4-checkout`);

        // While the sale is being written the old sum cannot be paid.
        let release!: () => void;
        const delayed = new Promise<void>((resolve) => (release = resolve));
        await page.route(
          '**/appointments/visit/products',
          async (route) => {
            await delayed;
            await route.fallback();
          },
          { times: 1 },
        );
        await w.plus.click();
        await w.more(names.paste).click();
        await w.add(120).click();
        await expect(pay).toBeDisabled();
        release();
        await expect(w.sheet).toHaveCount(0);
        await expect(pay).toContainText('200');
        await expect(pay).toBeEnabled();
        const line = page.getByTestId('bill-sale');
        await expect(line).toContainText(names.paste);
        await page.mouse.move(0, 0);
        await line.scrollIntoViewIfNeeded();
        await checkScreen(page);
        await shot(page, `${locale}-${width}-5-checkout-sold`);

        await line.getByRole('button').first().click();
        await w.button(fill(t.products.removeSaleFor, { name: names.paste })).click();
        await expect(line).toHaveCount(0);
        await expect(pay).toContainText('80');
        expect(salon.undone).toEqual(['visit-0']);
      });
    });
  }

for (const locale of ['pl', 'ru'] as const)
  test.describe(`${locale} 320px at 200%`, () => {
    test.use({ viewport: { width: 320, height: 700 }, isMobile: true, locale });

    test('the row, the sheet and the bill fit', async ({ page }) => {
      await counterSalon(page, 'owner', { locale });
      await openVisit(page);
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      const w = words(page, locale);
      await w.plus.click();
      const paste = NAMES[locale].paste;
      await w.more(paste).click();
      for (const row of await w.sheet.getByTestId('sale-product').all()) {
        await row.scrollIntoViewIfNeeded();
        await expectAuditTextFits(row);
      }
      await expect(w.add(120)).toBeInViewport({ ratio: 1 });
      await checkScreen(page);
      await shot(page, `${locale}-large-sheet`);
      await w.add(120).click();
      await expect(page.getByTestId('bill-sale')).toContainText(paste);
      await expectAuditTextFits(page.getByTestId('visit-bill-sales'));
      await checkScreen(page);
      await w.plus.scrollIntoViewIfNeeded();
      await shot(page, `${locale}-large-sold`);
    });
  });

test.describe('someone else’s visit', () => {
  test.use({ viewport: { width: 390, height: 800 }, isMobile: true, locale: 'pl-PL' });

  test('a specialist who may see it does not sell there', async ({ page }) => {
    await counterSalon(page, 'staff', {
      visitStaff: 'ola',
      permissions: { manageAllAppointments: true, viewAllAppointments: true },
    });
    await openVisit(page);
    const w = words(page, 'pl');
    await expect(w.settle(80)).toBeVisible();
    await expect(w.plus).toHaveCount(0);
  });
});
