import { usedProductsWords } from '../../mobile-business/src/screens/usedProductsWords';
import { expect, test, type Page, type Locator } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { backInShop, openStock } from './shop-screens';

const preview = useAuditPreview();
const t = DICTIONARIES.pl;
const base = '**' + auditBase;
const products = Array.from({ length: 72 }, (_, i) => ({
  id: String(i),
  name: 'London Grooming Professional Hydrating Conditioner Extra Strength ' + i,
  barcode: 'TV-' + i,
  active: true,
  priceGrosze: 12345678,
  stockQuantity: 1234,
  lowStockAt: null,
  lowStock: false,
  purchasePriceGrosze: null,
  supplier: null,
  inSalonShop: true,
  inMarketplace: false,
  catalogProductId: 'card-' + i,
}));
const first = products[0]!;
const last = products[71]!;

async function enlarge(page: Page, sample: Locator) {
  await expect(sample).toBeVisible();
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  expect(await size()).toBeCloseTo(before * 1.3, 1);
}

for (const width of [320, 390]) {
  test.describe('TV ' + width + 'px at 130%', () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    test.beforeEach(async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.route(base + '/products', (route) =>
        route.fulfill({ json: { products, sold30Days: [], reserved: [] } }),
      );
      await page.route(base + '/shop/catalog/*', (route) => {
        const id = route.request().url().split('/').pop()!;
        return route.fulfill({
          json: {
            id,
            name: id,
            brand: 'London Grooming',
            ean: '5900000' + id.slice(5),
            photoId: null,
          },
        });
      });
    });
    test('shop keeps the last product readable after an empty search', async ({ page }) => {
      await page.goto(preview());
      await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
      await enlarge(page, page.getByRole('heading', { name: t.shop.title }));
      const row = (name: string) => page.getByRole('button', { name, exact: true });
      await expectAuditTextFits(row(first.name));
      await expect(row(last.name)).toHaveCount(0);
      const list = page.getByTestId('products');
      // Variable-height rows extend the scroll range as FlatList measures each batch.
      await expect
        .poll(
          async () => {
            await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
            // FlatList can unmount an overscan row before it enters the viewport.
            return row(last.name).evaluateAll(([item]) => {
              if (!item) return false;
              const bounds = item.getBoundingClientRect();
              return bounds.top >= 0 && bounds.bottom <= innerHeight;
            });
          },
          { intervals: [100, 200, 300] },
        )
        .toBe(true);
      await expect(row(last.name)).toBeVisible();
      await expect(row(last.name)).toBeInViewport();
      const offset = () => list.evaluate((el) => el.scrollTop);
      const before = await offset();
      expect(before).toBeGreaterThan(844);
      await row(last.name).click();
      const back = page.getByRole('button', { name: t.shop.back, exact: true });
      await expect(back).toBeInViewport();
      await back.click();
      await expect.poll(offset).toBeCloseTo(before, 0);
      await expect(row(last.name)).toBeInViewport();
      await list.evaluate((el) => (el.scrollTop = 0));
      const search = page.getByRole('textbox', { name: t.products.search });
      await search.fill('missing');
      await expect(page.getByTestId('products-search-none')).toHaveText(t.products.searchNone);
      await search.fill('tv-71');
      await expectAuditTextFits(row(last.name));
      await expect(row(last.name)).toContainText(/123\s*456,78/);
      await row(last.name).click();
      await expect(row(last.name)).toHaveAttribute('aria-expanded', 'true');
      await row(last.name).click();
      await search.fill('');
      await expect(row(first.name)).toBeVisible();
    });
    test('visit picker keeps selection across EAN, empty and name searches', async ({ page }) => {
      const date = '2026-12-08';
      await page.clock.setFixedTime(new Date(date + 'T11:10:00Z'));
      const visit = {
        id: 'tv',
        date,
        time: '12:00',
        start: date + 'T11:00:00Z',
        end: date + 'T11:30:00Z',
        status: 'confirmed',
        service: { id: 'cut', name: 'Cut' },
        staff: { id: 'staff', displayName: 'Anna' },
        customer: { id: 'ewa', name: 'Ewa' },
        priceGrosze: 8000,
        paidAt: null,
        version: 1,
        durationMinutes: 30,
      };
      const path = base + '/appointments/tv';
      const reply = (url: string, json: unknown) => page.route(url, (r) => r.fulfill({ json }));
      await reply(base + '/calendar?*', {
        from: date,
        location: { timezone: 'Europe/Warsaw', currency: 'PLN' },
        staff: [],
        appointments: [visit],
      });
      await reply(path, visit);
      await reply(path + '/reservations', { reservations: [], toHandGrosze: 0 });
      await reply(path + '/products', { sales: [], totalGrosze: 0, usedProductIds: [] });
      await page.goto(preview());
      await page.getByRole('button', { name: /Ewa · Cut/ }).click();
      await page.getByRole('button', { name: usedProductsWords.pl.mark }).click();
      await enlarge(page, page.getByRole('heading', { name: usedProductsWords.pl.title }).last());
      const search = page.getByRole('textbox', { name: usedProductsWords.pl.search });
      const row = page.getByRole('checkbox', { name: last.name, exact: true });
      await expect(row).toHaveCount(0);
      await search.fill('590000071');
      await expectAuditTextFits(row);
      await row.click();
      await search.fill('missing');
      await expect(page.getByText(t.products.searchNone)).toBeVisible();
      await search.fill('STRENGTH 71');
      await expect(row).toBeChecked();
      await search.fill('');
      await expect(page.getByRole('checkbox', { name: first.name, exact: true })).toBeVisible();
    });
  });
}

for (const [locale, summary, pace] of [
  ['pl', 'Pokazane klientom: 1 z 1 produktu.', 'starczy na ~1 dzień'],
  ['en', 'Shown to clients: 1 of 1 product.', 'Estimated days left: 1'],
  ['uk', 'Показано клієнтам: 1 з 1 товару.', 'вистачить на ~1 дн.'],
  ['ru', 'Показано клиентам: 1 из 1 товара.', 'хватит на ~1 дн.'],
] as const) {
  test(`${locale}: one product and one day of stock are in the singular`, async ({ page }) => {
    await page.addInitScript((l) => localStorage.setItem('beauty.business.locale', l), locale);
    await installAuditSession(page, 'owner');
    await page.route(base + '/products', (route) =>
      route.fulfill({
        json: {
          products: [{ ...first, catalogProductId: null, stockQuantity: 1 }],
          sold30Days: [{ productId: first.id, quantity: 30 }],
          reserved: [],
        },
      }),
    );
    await page.goto(preview());
    await page.getByRole('tab', { name: DICTIONARIES[locale].shop.open, exact: true }).click();
    await openStock(page);
    await expect(page.getByText(summary, { exact: true })).toBeVisible();
    await backInShop(page);
    await backInShop(page);
    await page.getByRole('button', { name: first.name, exact: true }).click();
    await page
      .getByRole('button', { name: DICTIONARIES[locale].navigation.more, exact: true })
      .click();
    await expect(page.getByTestId('product-pace')).toContainText(pace);
  });
}
