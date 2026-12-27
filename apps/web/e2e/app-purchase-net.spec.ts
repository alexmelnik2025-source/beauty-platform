import { expect, test } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { formWords } from '../../mobile-business/src/screens/productFormWords';
import { pl } from '../../mobile-business/src/locales/pl';
import { ru } from '../../mobile-business/src/locales/ru';

const url = useAuditPreview();
const shots = process.env.PURCHASE_SHOTS;
const product = {
  id: 'cream',
  name: 'Krem',
  supplier: null,
  barcode: null,
  purchasePriceGrosze: 5000,
  lowStock: false,
  lowStockAt: null,
  active: true,
  priceGrosze: 15000,
  stockQuantity: 3,
  catalogProductId: null,
  inSalonShop: false,
  inMarketplace: false,
};

for (const { width, locale, scale } of [
  { width: 390, locale: 'ru' as const, scale: 100 },
  { width: 320, locale: 'pl' as const, scale: 200 },
]) {
  const w = formWords[locale],
    t = { pl, ru }[locale];
  test.describe(`purchase price without VAT ${locale} ${width}`, () => {
    test.use({
      viewport: { width, height: 844 },
      isMobile: true,
      deviceScaleFactor: 2,
      locale,
    });
    for (const vat of [23, null])
      test(vat ? 'a salon that pays VAT' : 'a salon that does not pay VAT', async ({ page }) => {
        await installAuditSession(page, 'owner');
        const saved: { purchasePriceGrosze: number; variants: unknown[] }[] = [];
        const changed: unknown[] = [];
        await page.route('**' + auditBase + '/products', (route) =>
          route.fulfill({
            json: {
              products: [product],
              sold30Days: [],
              reserved: [],
              productVatPercent: vat,
            },
          }),
        );
        await page.route('**' + auditBase + '/products/cream', (route) => {
          changed.push(route.request().postDataJSON());
          return route.fulfill({ json: product });
        });
        await page.route('**' + auditBase + '/shop/catalog/form', (route) => {
          if (route.request().method() === 'GET')
            return route.fulfill({ json: { drafts: [], marketVerified: false, shipping: false } });
          saved.push(route.request().postDataJSON());
          return route.fulfill({ status: 201, json: { status: 'active', ids: ['x'] } });
        });
        const shot = async (name: string) => {
          if (shots && scale === 100)
            await page.screenshot({ path: `${shots}/${name}${vat ? '' : '-no-vat'}.png` });
        };
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const field = (name: string) => page.getByRole('textbox', { name, exact: true });
        const vatSwitch = page.getByRole('switch', { name: w.costHasVat, exact: true });
        const withVat = w.costWithVat.replace('{percent}', '23%');
        await page.goto(url());
        if (scale !== 100)
          await page.addStyleTag({
            content: `* { -webkit-text-size-adjust: ${scale}% !important }`,
          });
        await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
        await button(t.products.add).click();
        await field(w.name).fill('Clay');
        await button(w.next).click();
        await field(w.price).fill('150');
        await expect(page.getByText(w.costHint, { exact: true })).toBeVisible();
        if (!vat) {
          await field(w.cost).fill('60');
          await expect(vatSwitch).toHaveCount(0);
          await expect(page.getByText(/90,00.*60%/)).toBeVisible();
          await shot('form');
          await button(w.save).click();
          await expect.poll(() => saved.length).toBe(1);
          expect(saved[0]).toMatchObject({ purchasePriceGrosze: 6000 });
          return;
        }
        await field(w.costNet).fill('60');
        await expect(page.getByText(/61,95.*51%/)).toBeVisible();
        await expect(page.getByText(w.marginNet, { exact: true })).toBeVisible();
        await shot('form-net');
        await vatSwitch.click();
        await field(withVat).fill('73,80');
        await expect(page.getByTestId('purchase-net')).toContainText('60,00');
        await expect(page.getByText(/61,95.*51%/)).toBeVisible();
        // What was typed stays, so turning the switch never moves the price.
        for (let i = 0; i < 6; i++) await vatSwitch.click();
        await expect(field(withVat)).toHaveValue('73,80');
        await expect(page.getByTestId('purchase-net')).toContainText('60,00');
        const box = (await vatSwitch.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        await shot('form-with-vat');
        // A size starts with the same price and its own switch.
        await button(w.add).click();
        await field(w.size).fill('50 ml');
        await expect(field(withVat).last()).toHaveValue('73,80');
        await shot('variant');
        await button(w.done).click();
        await button(w.save).click();
        await expect.poll(() => saved.length).toBe(1);
        expect(saved[0]).toMatchObject({
          purchasePriceGrosze: 6000,
          variants: [{ purchasePriceGrosze: 6000 }],
        });
        // The same in the list: the saved price is shown and changed without VAT.
        await button(product.name).click();
        await button(t.products.changeFor.replace('{name}', product.name)).click();
        await expect(field(w.purchase + ' · ' + w.costNet)).toHaveValue('50');
        await vatSwitch.click();
        await field(w.purchase + ' · ' + withVat).fill('73,80');
        await expect(page.getByTestId('purchase-net')).toContainText('60,00');
        await page.getByTestId('purchase-net').scrollIntoViewIfNeeded();
        await shot('list-edit');
        await button(t.products.save).click();
        await expect.poll(() => changed).toMatchObject([{ purchasePriceGrosze: 6000 }]);
      });
  });
}
