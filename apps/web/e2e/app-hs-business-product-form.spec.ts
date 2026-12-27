import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { formWords } from '../../mobile-business/src/screens/productFormWords';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
const preview = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
async function enlarge(page: Page) {
  const sample = page
    .getByRole('tab', { name: pl.navigation.calendar, exact: true })
    .getByText(pl.navigation.calendar);
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
}
test('product visibility, prices and variants at 320px and 200%', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const product = {
    id: 'cream',
    name: 'Krem',
    supplier: 'Lab',
    barcode: null,
    purchasePriceGrosze: null,
    lowStock: false,
    lowStockAt: null,
    active: true,
    priceGrosze: 2500,
    stockQuantity: 3,
    catalogProductId: null,
    inSalonShop: false,
    inMarketplace: false,
  };
  await page.route('**' + auditBase + '/products', (r) =>
    r.fulfill({ json: { products: [product], sold30Days: [], reserved: [] } }),
  );
  await page.route('**' + auditBase + '/shop/catalog/form', (r) =>
    r.fulfill({ json: { drafts: [], marketVerified: false, shipping: false } }),
  );
  await page.goto(preview());
  await enlarge(page);
  await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  await button(product.name).click();
  for (const name of [simpleShopWords.pl.salon, simpleShopWords.pl.market]) {
    await expectAuditTextFits(page.getByText(name, { exact: true }));
    const toggle = page.getByRole('switch', { name, exact: true });
    await toggle.scrollIntoViewIfNeeded();
    await expect(toggle).toBeInViewport({ ratio: 1 });
  }
  await button(product.name).click();
  await button(pl.products.add).click();
  const w = formWords.pl;
  await expectAuditTextFits(page.getByRole('heading', { name: pl.products.newName }));
  await expectAuditTextFits(button(w.draft));
  await expectAuditTextFits(page.getByText(w.search, { exact: true }));
  await expect
    .poll(() => field(w.search).evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeLessThanOrEqual(1);
  await field(w.name).fill('Pomada');
  await field(w.brand).fill('Laboratorium');
  const category = button(w.categories[1]!);
  await expectAuditTextFits(category);
  await category.click();
  await button(w.next).click();
  await field(w.price).fill('1250,99');
  await field(w.compare).fill('1500,99');
  await expectAuditTextFits(page.getByText(w.compare, { exact: true }));
  await expect(field(w.compare)).toBeInViewport({ ratio: 1 });
  await button(w.add).click();
  await field(w.size).fill('250 ml');
  await field(w.price).last().fill('1250,99');
  await button(w.done).click();
  await expect(page.getByText(/250 ml ›/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
test('visit product picker keeps search and selection readable at 200%', async ({ page }) => {
  const date = '2026-12-08';
  // The products used are marked from the start of the visit on, so the visit has just begun.
  await page.clock.setFixedTime(new Date(date + 'T11:05:00Z'));
  await installAuditSession(page, 'owner');
  const visit = {
    id: 'og',
    date,
    time: '12:00',
    start: date + 'T11:00:00Z',
    end: date + 'T11:30:00Z',
    status: 'confirmed',
    service: { id: 'cut', name: 'Strzyżenie' },
    staff: { id: 'staff', displayName: 'Anna' },
    customer: { id: 'ewa', name: 'Ewa' },
    priceGrosze: 8000,
    paidAt: null,
    version: 1,
    durationMinutes: 30,
    note: 'Wrażliwa skóra',
  };
  const path = auditBase + '/appointments/og';
  const product = {
    id: 'cream',
    name: 'Krem regenerujący',
    barcode: null,
    catalogProductId: null,
    active: true,
    priceGrosze: 1400,
    stockQuantity: 8,
  };
  const replies: Record<string, unknown> = {
    [auditBase + '/calendar']: {
      from: date,
      location: { timezone: 'Europe/Warsaw', currency: 'PLN' },
      staff: [],
      appointments: [visit],
    },
    [path]: visit,
    [path + '/photos']: { items: [] },
    [path + '/coupons']: { tier: null, applied: [], available: [] },
    [path + '/reservations']: { reservations: [], toHandGrosze: 0 },
    [path + '/products']: { sales: [], totalGrosze: 0, usedProductIds: [] },
    [auditBase + '/products']: { products: [product], sold30Days: [] },
  };
  await page.route('**' + auditBase + '/**', (r) => {
    const url = new URL(r.request().url()).pathname;
    return url in replies ? r.fulfill({ json: replies[url] }) : r.fallback();
  });
  await page.goto(preview());
  await enlarge(page);
  await page.getByRole('button', { name: /Ewa · Strzyżenie/ }).click();
  await page.getByRole('button', { name: '+ Zaznacz produkty' }).click();
  const search = 'Szukaj lub wpisz kod kreskowy';
  await expectAuditTextFits(page.getByText(search, { exact: true }));
  await page.getByRole('textbox', { name: search }).fill('krem');
  const option = page.getByRole('checkbox', { name: product.name });
  await option.click();
  await expect(option).toBeChecked();
  await expectAuditTextFits(option);
  const done = page.getByRole('button', { name: 'Gotowe · 1' });
  await expectAuditTextFits(done);
  await expect(done).toBeInViewport({ ratio: 1 });
});
