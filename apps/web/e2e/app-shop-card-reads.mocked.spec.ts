import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { fill } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

/** 300 products with a card each: one delivery must not read the cards of all rows again. */
const url = useAuditPreview();
test.use({ locale: 'pl', viewport: { width: 390, height: 844 }, isMobile: true });

test('a change of one product reads only its own card again', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-07T09:00:00Z') });
  await installAuditSession(page, 'owner');
  const products = Array.from({ length: 300 }, (_, i) => ({
    id: 'p' + i,
    name: 'Produkt ' + i,
    supplier: null,
    active: true,
    stockQuantity: 3,
    priceGrosze: 2500,
    lowStock: false,
    lowStockAt: null,
    barcode: null,
    purchasePriceGrosze: null,
    inSalonShop: true,
    inMarketplace: false,
    catalogProductId: 'card-' + i,
  }));
  await page.route('**' + auditBase + '/products', (r) =>
    r.fulfill({ json: { products, sold30Days: [], reserved: [] } }),
  );
  await page.route('**' + auditBase + '/products/p0/restock', (r) => {
    products[0] = { ...products[0]!, stockQuantity: 8 };
    return r.fulfill({ json: products[0] });
  });
  const cards: string[] = [];
  await page.route(/\/catalog\/card-\d+$|\/catalog\/[^?]*card-\d+$/, (r) => {
    const id = new URL(r.request().url()).pathname.split('/').pop()!;
    cards.push(id);
    return r.fulfill({
      json: { id, name: id, brand: null, category: 'styling', photoId: null, sellers: 1 },
    });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const quiet = async () => {
    for (let seen = -1; seen !== cards.length;) {
      seen = cards.length;
      await page.clock.runFor(500);
      await page.waitForTimeout(300);
    }
  };
  await page.goto(url());
  await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
  await expect(button('Produkt 1')).toBeVisible();
  // The list draws its first rows, then a larger portion: on a slow machine the second one is late,
  // and its first reading would look like a repeated one below.
  await expect
    .poll(async () => {
      await page.clock.runFor(100);
      return cards.includes('card-31');
    })
    .toBe(true);
  await quiet();
  expect(cards).toContain('card-5');
  test.info().annotations.push({ type: 'cards-at-start', description: String(cards.length) });
  const before = new Set(cards);

  cards.length = 0;
  await button('Produkt 0').click();
  const receive = fill(pl.products.restockFor, { name: 'Produkt 0' });
  await button(receive).click();
  await page.getByLabel(receive, { exact: true }).fill('5');
  await button(pl.products.restockAdd).click();
  await expect(page.getByText(fill(pl.shop.pieces, { n: '8' }))).toBeVisible();
  await button('Produkt 0').click();
  await expect(button('Produkt 1')).toBeVisible();
  await quiet();
  test.info().annotations.push({ type: 'cards-after', description: String(cards.length) });
  // The list draws more rows when it wants to: a row seen for the first time reads its card once.
  // Of the cards read before, only the changed product's is read again.
  expect(cards.filter((id) => before.has(id))).toEqual(['card-0']);
  expect(new Set(cards).size).toBe(cards.length);

  // A card changed by someone else shows up with the next reading a minute later.
  cards.length = 0;
  await page.clock.runFor(61_000);
  await button('Produkt 0').click();
  await button(receive).click();
  await page.getByLabel(receive, { exact: true }).fill('5');
  await button(pl.products.restockAdd).click();
  await expect(page.getByLabel(receive, { exact: true })).toHaveAttribute('role', 'button');
  await button('Produkt 0').click();
  await quiet();
  expect(cards).toContain('card-5');
});
