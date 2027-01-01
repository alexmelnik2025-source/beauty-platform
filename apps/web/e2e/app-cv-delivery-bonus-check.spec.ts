import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openStock } from './shop-screens';

const url = useAuditPreview();
const base = '**' + auditBase;
const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });
async function layout(scope: Locator) {
  await expectAuditTextFits(scope);
  await expect(scope).not.toContainText(/undefined|\{\w+\}|(?:shipping|products|shop)\.\w+/);
  for (const control of await scope.locator('input, [role=button]').all()) {
    await expect(control).toHaveAccessibleName(/\S/);
    const box = await control.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
}
const org = '**/v1/organizations/org';
const product = {
  id: 'wax',
  name: 'Pomada do włosów',
  active: true,
  stockQuantity: 3,
  priceGrosze: 2500,
  lowStock: false,
  lowStockAt: null,
  supplier: null,
  barcode: null,
  purchasePriceGrosze: null,
  catalogProductId: null,
  inSalonShop: true,
  inMarketplace: false,
};

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  const t = DICTIONARIES[locale],
    p = t.products,
    c = t.clients,
    b = c.bonus;
  for (const width of [320, 390]) {
    test.describe(locale + ' ' + width + 'px at 130%', () => {
      test.use({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, locale });
      test('delivery checks movements before retry and stocktake keeps the draft with fresh counts', async ({
        page,
      }) => {
        await installAuditSession(page, 'owner');
        let stock = 3,
          writes = 0,
          reads = 0,
          counts = 0;
        const path = base + '/products';
        await page.route(path, (r) =>
          r.fulfill({ json: { products: [{ ...product, stockQuantity: stock }], sold30Days: [] } }),
        );
        await page.route(path + '/delivery', (r) => {
          writes++;
          stock += 4;
          return r.abort('connectionreset');
        });
        await page.route(path + '/wax/stock-history', (r) => {
          reads++;
          if (reads === 1) return r.fulfill({ status: 503, json: {} });
          return r.fulfill({
            json: { movements: [{ id: 'd', kind: 'delivery', change: 4, quantityAfter: 7 }] },
          });
        });
        await page.route(path + '/stocktake', (r) => {
          counts++;
          return r.fulfill({ status: 400, json: { error: { code: 'VALIDATION_ERROR' } } });
        });
        await page.goto(url());
        await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
        await enlargeText(button(page, product.name).getByText(product.name), width);
        await openStock(page);
        await button(page, p.delivery).click();
        const delivery = page.getByTestId('delivery');
        await delivery.getByLabel(fill(p.deliveryCame, { name: product.name })).fill('4');
        const receive = button(delivery, fill(p.deliverySave, { n: '4' }));
        await receive.click();
        await expect(delivery.getByRole('alert')).toContainText(t.offline.title);
        await layout(delivery);
        await receive.click();
        await expect(delivery.getByRole('alert')).toContainText(t.error.generic);
        await expect(receive).toBeDisabled();
        expect(writes).toBe(1);
        await button(delivery, t.day.refresh).click();
        await expect(page.getByTestId('delivery-done')).toContainText(
          fill(p.deliveryDone, { pieces: '4', products: '1' }),
        );
        expect({ writes, reads }).toEqual({ writes: 1, reads: 2 });
        const toggle = button(page, p.stocktake);
        await toggle.click();
        const card = page.getByTestId('stocktake');
        const field = card.getByLabel(fill(p.stocktakeCount, { name: product.name }));
        await field.fill('005');
        await button(card, p.stocktakeSave).click();
        await expect(field).toHaveAccessibleDescription('! ' + t.error.generic);
        await toggle.click();
        stock = 9;
        await toggle.click();
        await expect(field).toHaveValue('005');
        await expect(card).toContainText(fill(p.stocktakeWas, { n: '9' }));
        await expect(field).toHaveAccessibleDescription('! ' + c.bonus.changed);
        await expect(button(card, p.stocktakeSave)).toBeDisabled();
        await layout(card);
        // The count was made against the old balance: it must be typed again.
        await field.fill('');
        await field.fill('005');
        await expect(card.getByRole('alert')).toHaveCount(0);
        stock = 10;
        await button(card, p.stocktakeSave).click();
        await expect(card).toContainText(fill(p.stocktakeWas, { n: '10' }));
        await expect(field).toHaveValue('005');
        await expect(button(card, p.stocktakeSave)).toBeDisabled();
        expect(counts).toBe(1);
      });
      test('only new adjustments count and refreshing a cancelled coupon never cancels twice', async ({
        page,
      }) => {
        await installAuditSession(page, 'owner', { frontDesk: true });
        const client = { id: 'cv', name: 'Anna', tags: [], email: null, phone: null };
        const reply = (path: string, json: unknown) =>
          page.route(org + path, (r) => r.fulfill({ json }));
        await reply('/customers/tags', { tags: [] });
        await reply('/customers?*', [client]);
        await reply('/customers/cv', {
          ...client,
          version: 1,
          locale,
          visits: [],
          summary: { lastVisitAt: null },
          products: { purchases: [], totals: [] },
          note: null,
          marketingConsent: null,
        });
        await reply('/loyalty/program', { enabled: true });
        const path = org + '/loyalty/accounts/cv';
        const coupon = {
          id: 'one',
          code: 'CV123',
          name: 'Salon',
          version: 1,
          status: 'active',
          expiresAt: null,
        };
        const old = {
          id: 'old',
          points: 2.5,
          type: 'adjust',
          note: 'Correction',
          balanceAfter: 2.5,
          createdAt: '2026-12-01T10:00:00Z',
        };
        let adjustments = 0,
          cancels = 0,
          failed = false;
        await page.route(path, (r) => {
          if (cancels === 2 && !failed) {
            failed = true;
            return r.fulfill({ status: 500, json: {} });
          }
          return r.fulfill({
            json: {
              customer: { id: 'cv' },
              balance: adjustments === 2 ? 5 : 2.5,
              lifetimeEarned: 0,
              coupons: cancels === 2 ? [] : [coupon],
              transactions:
                adjustments === 2 ? [{ ...old, id: 'new', balanceAfter: 5 }, old] : [old],
            },
          });
        });
        await page.route(path + '/adjustments', (r) => {
          adjustments++;
          return r.abort('connectionreset');
        });
        await page.route(org + '/loyalty/coupons/one/cancel', (r) => {
          cancels++;
          return cancels === 1
            ? r.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } })
            : r.fulfill({ json: { ...coupon, status: 'cancelled' } });
        });
        await page.goto(url());
        await page.getByRole('tab', { name: c.open, exact: true }).click();
        await enlargeText(page.getByRole('heading', { name: c.title, exact: true }), width);
        await button(page, c.card + ': ' + client.name).click();
        await button(page, t.navigation.more).click();
        await button(page, b.adjustOpen).click();
        const form = page.getByTestId('bonus-adjust');
        await form.getByLabel(b.adjustPoints).fill('2,5');
        await form.getByLabel(b.adjustReason).fill(old.note);
        await button(form, b.adjust).click();
        await expect(form.getByRole('alert')).toContainText(t.offline.title);
        await expect(button(form, b.adjust)).toBeEnabled();
        await layout(form);
        await button(form, b.adjust).click();
        await expect(page.getByRole('status')).toHaveText(b.adjusted);
        await expect(form).toHaveCount(0);
        expect(adjustments).toBe(2);
        const cancel = button(page, fill(b.cancelOne, { code: coupon.code }));
        const row = page.getByTestId('bonus-coupon').filter({ hasText: coupon.code });
        await cancel.click();
        await button(page, b.cancelYes).click();
        await expect(row.getByRole('alert')).toContainText(b.changed);
        await layout(row);
        await cancel.click();
        await button(page, b.cancelYes).click();
        await expect(page.getByRole('status')).toHaveText(b.cancelled);
        await expect(cancel).toHaveCount(0);
        const refresh = button(page, t.day.refresh);
        await expect(refresh).toHaveAccessibleName(t.day.refresh);
        await layout(refresh.locator('..'));
        await refresh.click();
        await expect(refresh).toHaveCount(0);
        expect(cancels).toBe(2);
      });
    });
  }
}
