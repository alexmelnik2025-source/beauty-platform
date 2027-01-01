import { saleSheet, usedRow } from './sale-sheet';
import { usedProductsWords } from '../../mobile-business/src/screens/usedProductsWords';
import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { auditBase as base, installAuditSession, useAuditPreview } from './audit-business';
import { enlargeText } from './app-audit-client-fixture';
import { visitCheckout } from './visit-checkout';

const url = useAuditPreview();
const path = base + '/appointments/visit';
const date = '2026-12-15';
const coupon = { id: 'promo', code: 'TEST24', name: 'Promo', discountGrosze: 500, problem: null };
const products = ['Krem', 'Maska', 'Olej'].map((name, i) => ({
  name,
  id: String(i),
  priceGrosze: 2500,
  active: true,
  stockQuantity: 8,
  barcode: i === 0 ? '5901234567893' : null,
  catalogProductId: i === 0 ? 'card' : null,
}));
async function tap(control: Locator) {
  await expect(control).toHaveAccessibleName(/\S/);
  await expect(control).toBeEnabled();
  const box = (await control.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await control.click();
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(locale + ' ' + width + 'px at 130%', () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 844 } });
      for (const role of ['owner', 'staff'] as const) {
        test(
          role + ' reconciles visit sales, used products and coupons, preserving voucher input',
          async ({ page }) => {
            const t = DICTIONARIES[locale],
              p = t.products,
              c = t.visit.coupons,
              v = t.vouchers;
            await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
            await installAuditSession(page, role);
            const staff = {
              id: 'staff',
              displayName: 'Anna',
              active: true,
              serviceIds: ['cut'],
              sortOrder: 0,
            };
            const visit = {
              id: 'visit',
              date,
              time: '12:00',
              start: date + 'T11:00:00Z',
              end: date + 'T11:30:00Z',
              version: 1,
              status: 'completed',
              durationMinutes: 30,
              staff,
              customer: { id: 'ewa', name: 'Ewa' },
              service: { id: 'cut', name: 'Cut' },
              priceGrosze: 8000,
              discountGrosze: 0,
              tipGrosze: 0,
              paidAt: null,
            };
            const location = {
              id: 'loc',
              name: 'Studio',
              timezone: 'Europe/Warsaw',
              currency: 'PLN',
            };
            const reads: Record<string, unknown> = {
              [base + '/calendar']: { from: date, location, staff: [], appointments: [visit] },
              [base + '/waitlist']: { items: [] },
              [base + '/staff']: [{ ...staff, userId: role === 'staff' ? 'user' : null }],
              [path]: visit,
              [path + '/photos']: { items: [] },
              [path + '/reservations']: { reservations: [], toHandGrosze: 0 },
              [path + '/gift-voucher-payments']: { payments: [], totalGrosze: 0 },
            };
            let quantity = 1,
              posts = 0,
              salesReads = 0,
              catalogues = 0,
              failCard = false;
            const used: string[] = [],
              puts: string[] = [],
              versions: number[] = [];
            const sales = () => ({
              sales: [
                {
                  id: 'one',
                  productId: '0',
                  name: 'Krem',
                  quantity,
                  unitPriceGrosze: 2500,
                  totalGrosze: quantity * 2500,
                },
              ],
              totalGrosze: quantity * 2500,
              usedProductIds: used,
            });
            let releaseCode!: () => void;
            const codeSnapshot = new Promise<void>((resolve) => {
              releaseCode = resolve;
            });
            let releaseCoupon!: () => void;
            const couponSnapshot = new Promise<void>((resolve) => {
              releaseCoupon = resolve;
            });
            let release!: () => void;
            const snapshot = new Promise<void>((resolve) => {
              release = resolve;
            });
            await page.route('**' + base + '/**', async (route) => {
              const req = route.request(),
                key = new URL(req.url()).pathname;
              if (key === base + '/products') {
                if ([1, 2, 5].includes(++catalogues) || (puts.length === 3 && quantity === 3))
                  return route.fulfill({ status: 503 });
                return route.fulfill({ json: { products, sold30Days: [] } });
              }
              if (key === path + '/products/one' && req.method() === 'DELETE') {
                quantity--;
                return route.fulfill({ json: sales() });
              }
              if (key === path + '/products') {
                if (req.method() === 'POST') {
                  quantity++;
                  if (++posts === 1) return route.abort('connectionreset');
                } else if (++salesReads === 2) await snapshot;
                return route.fulfill({ json: sales() });
              }
              if (key === base + '/shop/catalog/card') {
                const fail = failCard;
                failCard = false;
                return fail
                  ? route.fulfill({ status: 503 })
                  : route.fulfill({ json: { id: 'card', brand: 'CY' } });
              }
              if (key.startsWith(path + '/used-products/')) {
                const id = key.split('/').pop()!;
                puts.push(id);
                used.push(id);
                if (puts.length === 2) return route.abort('connectionreset');
                return route.fulfill({ json: sales() });
              }
              if (key === path && versions.length === 1) await codeSnapshot;
              if (key === path && versions.length === 2) await couponSnapshot;
              if (key === path + '/coupons') {
                if (req.method() === 'POST') {
                  versions.push(req.postDataJSON().version);
                  visit.version++;
                  if (versions.length === 2) visit.discountGrosze = 500;
                  return route.abort('connectionreset');
                }
                return route.fulfill({
                  json: {
                    tier: null,
                    applied: visit.discountGrosze ? [coupon] : [],
                    available: visit.discountGrosze ? [] : [coupon],
                  },
                });
              }
              if (key === base + '/gift-vouchers/code/ABCD1234')
                return route.abort('connectionreset');
              return key in reads ? route.fulfill({ json: reads[key] }) : route.fallback();
            });
            await page.goto(url());
            await page.getByRole('button', { name: /Ewa.*Cut/ }).click();
            await enlargeText(page.getByRole('heading', { name: '12:00–12:30' }), width);
            const button = (name: string) => page.getByRole('button', { name, exact: true });
            const checkout = visitCheckout(page, locale);
            await expect.poll(() => catalogues).toBe(1);
            await tap(checkout.open);
            await tap(checkout.add);
            const section = page.getByTestId('visit-products');
            const retry = button(t.retry + ': ' + p.sold);
            await expect(section.getByText('Krem', { exact: true })).toBeVisible();
            await tap(retry);
            const picker = saleSheet(page, locale);
            await tap(picker.open);
            const code = picker.search;
            await code.fill('5901234567893');
            const sell = picker.product('Krem');
            await code.press('Enter');
            await expect(picker.sheet).toContainText(t.error.network);
            await expect.poll(() => salesReads).toBe(2);
            await expect(sell).toBeDisabled();
            if (role === 'staff' && width === 390) {
              await tap(picker.close);
              await tap(checkout.close);
              await tap(button(t.visit.back));
              await page.getByRole('button', { name: /Ewa.*Cut/ }).click();
              await expect(page.getByRole('heading', { name: '12:00–12:30' })).toBeVisible();
              await checkout.openProducts();
            }
            release();
            await expect(section.getByText('Krem × 2')).toBeVisible();
            if (role === 'staff' && width === 390) await tap(picker.open);
            await expect(code).toHaveValue('');
            expect(posts).toBe(1);
            await tap(sell);
            await expect(section.getByText('Krem × 3')).toBeVisible();
            await tap(picker.close);
            await tap(retry);
            await expect(picker.open).toBeEnabled();
            expect(salesReads).toBe(2);
            expect(posts).toBe(2);

            await tap(checkout.close);
            // The sale sheet has read the card for its picture. Marking reads it for the brand.
            failCard = true;
            await usedRow(page, locale).open();
            await tap(button(t.day.refresh));
            await expect(page.getByText(/CY ·/)).toBeVisible();
            const check = (name: string) => page.getByRole('checkbox', { name, exact: true });
            for (const product of products) await tap(check(product.name));
            const submit = (n: number) =>
              button(fill(usedProductsWords[locale].done, { n: String(n) }));
            await tap(submit(3));
            await expect(page.getByText(t.error.network, { exact: true })).toBeVisible();
            // Saved before the connection was lost; it can still be taken off the list.
            await expect(check('Krem')).toBeChecked();
            await expect(check('Olej')).toBeChecked();
            await tap(submit(3));
            await expect(
              usedRow(page, locale).row.and(page.getByRole('button', { name: /Olej/ })),
            ).toBeVisible();
            expect(puts).toEqual(['0', '1', '2']);
            await expect(button(t.retry + ': ' + usedProductsWords[locale].title)).toBeVisible();
            await checkout.openProducts();
            // The catalogue is still out of reach: nothing new to sell, but a sale can be taken off.
            await expect(picker.open).toHaveCount(0);
            await tap(button(fill(p.removeSaleFor, { name: 'Krem' })));
            await expect(section.getByText('Krem × 2')).toBeVisible();
            await expect(picker.open).toBeEnabled();
            await tap(checkout.close);

            const coupons = page.getByRole('heading', { name: c.title, exact: true }).locator('..');
            const field = coupons.getByRole('textbox', { name: c.code });
            await field.fill(coupon.code);
            await tap(button(c.useCode));
            await expect(coupons).toContainText(t.error.network);
            releaseCode();
            const apply = button(fill(c.useOne, { code: coupon.code }));
            await expect(apply).toBeEnabled();
            await expect(field).toHaveValue(coupon.code);
            await expect(page.getByTestId('offline-banner')).toHaveCount(1);
            await expect(coupons.getByRole('alert')).toHaveText(t.offline.title);
            await tap(apply);
            await expect(coupons).toContainText(t.error.network);
            await expect(apply).toBeDisabled();
            releaseCoupon();
            await expect(button(fill(c.removeOne, { code: coupon.code }))).toBeEnabled();
            await expect(apply).toHaveCount(0);
            await expect(field).toHaveValue('');
            expect(versions).toEqual([1, 2]);

            const vouchers = page.getByTestId('visit-vouchers');
            await tap(checkout.open);
            await tap(checkout.method('voucher'));
            await tap(checkout.voucher);
            const voucher = vouchers.getByLabel(v.code, { exact: true }),
              amount = vouchers.getByLabel(v.payAmount, { exact: true });
            await voucher.fill('ABCD-1234');
            await amount.fill('12,50');
            await tap(button(v.pay));
            await expect(vouchers).toContainText(t.error.network);
            await expect(voucher).toHaveValue('ABCD-1234');
            await expect(amount).toHaveValue('12,50');
          },
        );
      }
    });
  }
}
