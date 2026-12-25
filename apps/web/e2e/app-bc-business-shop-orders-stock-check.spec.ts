import { openImport } from './product-import';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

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
async function twice(control: Locator) {
  await expect(control).toBeEnabled();
  await control.evaluate((node: HTMLElement) => {
    node.click();
    node.click();
  });
}
const product = {
  id: 'wax',
  name: 'Pomada do włosów bardzo długich',
  active: true,
  priceGrosze: 2500,
  stockQuantity: 3,
  lowStock: false,
  lowStockAt: null,
  purchasePriceGrosze: null,
  supplier: null,
  barcode: null,
  catalogProductId: null,
  inMarketplace: false,
  inSalonShop: true,
};
for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  const t = DICTIONARIES[locale];
  const o = t.businessMenu.orders;
  for (const width of [320, 390]) {
    test.describe(locale + ' ' + width + 'px at 130%', () => {
      test.use({ viewport: { width, height: 844 }, isMobile: true, locale });
      test('shipping validation, single submission and empty tabs', async ({ page }) => {
        await installAuditSession(page, 'owner');
        const order = {
          id: 'o',
          name: 'Anna',
          items: [{ ...product, quantity: 1 }],
          street: 'Rynek 10',
          city: 'Warszawa',
          country: 'PL',
          totalGrosze: 2500,
          currency: 'PLN',
          status: 'accepted',
        };
        await page.route(base + '/shop/reservations?*', (route) =>
          route.fulfill({ json: { orders: [], currency: 'PLN', openCount: 0 } }),
        );
        await page.route(base + '/shop/orders', (route) =>
          route.fulfill({ json: { orders: [order] } }),
        );
        let writes = 0;
        let release!: () => void;
        const wait = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route(base + '/shop/orders/o/status', async (route) => {
          writes++;
          await wait;
          await route.fulfill({ json: { ...order, ...route.request().postDataJSON() } });
        });
        await page.goto(url());
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
        await button(page, o.title).click();
        const card = page.getByRole('group', { name: 'Anna · ' + t.shipping.title });
        const row = page.getByTestId('order-sheet');
        await enlargeText(page.getByRole('heading', { name: o.title, exact: true }), width);
        await card.getByRole('button', { name: t.shipping.ship }).click();
        await button(row, t.shipping.ship).click();
        const field = row.getByLabel(t.shipping.tracking, { exact: true });
        await button(row, t.shipping.ship).click();
        await expect(field).toHaveAttribute('aria-invalid', 'true');
        await expect(field).toHaveAccessibleDescription('! ' + t.shipping.missingTracking);
        await layout(row);
        await field.fill('ABC123');
        try {
          await twice(button(row, t.shipping.ship));
          await expect.poll(() => writes).toBe(1);
          await expect(button(page, o.tabDone)).toBeDisabled();
        } finally {
          release();
        }
        await expect(row).toContainText('ABC123');
        expect(writes).toBe(1);
        await button(row, t.shipping.back).click();
        await button(page, o.tabDone).click();
        await expect(page.getByText(o.emptyDone, { exact: true })).toBeVisible();
      });
      test('a visit reconciles one handover after a lost response', async ({ page }) => {
        await installAuditSession(page, 'owner');
        const date = '2026-12-03';
        const visit = {
          id: 'visit',
          version: 1,
          date,
          time: '12:00',
          start: date + 'T11:00:00Z',
          end: date + 'T11:30:00Z',
          status: 'completed',
          durationMinutes: 30,
          service: { id: 'svc', name: 'Strzyżenie' },
          staff: { id: 'staff', displayName: 'Anna' },
          customer: { id: 'client', name: 'Ewa' },
          priceGrosze: 5000,
          tipGrosze: 0,
          paidAt: null,
        };
        const path = '**' + auditBase + '/appointments/visit';
        await page.clock.setFixedTime(new Date(date + 'T14:00:00Z'));
        await page.route('**' + auditBase + '/calendar?*', (route) =>
          route.fulfill({
            json: {
              from: date,
              location: { id: 'loc', timezone: 'Europe/Warsaw', currency: 'PLN' },
              staff: [],
              appointments: [visit],
            },
          }),
        );
        await page.route(path, (route) => route.fulfill({ json: visit }));
        const item = {
          id: 'reserved',
          name: product.name,
          quantity: 2,
          totalGrosze: 5000,
          status: 'reserved',
        };
        await page.route(path + '/reservations', (route) =>
          route.fulfill({ json: { reservations: [item], toHandGrosze: 5000 } }),
        );

        let writes = 0;
        await page.route(path + '/reservations/reserved/hand-over', async (route) => {
          writes++;
          item.status = 'handed';
          await route.abort('connectionreset');
        });
        await page.goto(url());
        await page.getByRole('button', { name: /Ewa.*Strzyżenie/ }).click();
        const section = page.getByTestId('visit-to-hand');
        await enlargeText(section.getByRole('heading'), width);
        await layout(section);
        await button(section, fill(t.products.toHandGiveFor, { name: product.name })).click();
        await twice(button(page, t.businessMenu.orders.confirmHand));
        await expect(section.getByText(t.products.toHandHanded, { exact: true })).toBeVisible();
        await expect(section.getByRole('button')).toHaveCount(0);
        await expect(section).not.toContainText(t.products.toHandTotal.split('{amount}')[0]!);
        await expect(section.getByRole('alert')).toHaveCount(0);
        expect(writes).toBe(1);
      });
      test('stocktake errors stay with submitted rows and Base retries a failed read', async ({
        page,
      }) => {
        await installAuditSession(page, 'owner');
        const products = [
          { ...product, id: 'other', name: 'Aloe' },
          product,
          { ...product, id: 'oil', name: 'Serum' },
        ];
        await page.route(base + '/products', (route) =>
          route.fulfill({ json: { products, sold30Days: [] } }),
        );
        await page.route(base + '/products/stocktake', (route) =>
          route.fulfill({
            status: 400,
            json: {
              error: {
                code: 'VALIDATION_ERROR',
                message: 'Invalid',
                details: [{ path: 'counts.1.quantity', message: 'Invalid' }],
              },
            },
          }),
        );
        const integration = base + '/shop/integrations/base';
        await page.route(integration, (route) => route.fulfill({ json: { connected: false } }));
        await page.route(integration, (route) => route.fulfill({ status: 503, json: {} }), {
          times: 1,
        });
        await page.goto(url());
        await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
        await enlargeText(button(page, product.name).getByText(product.name), width);
        await button(page, t.products.stocktake).click();
        const card = page.getByTestId('stocktake');
        const count = (name: string) =>
          card.getByRole('textbox', { name: fill(t.products.stocktakeCount, { name }) });
        const title = card.getByText(product.name, { exact: true });
        const titleBox = (await title.boundingBox())!;
        const fieldBox = (await count(product.name).boundingBox())!;
        expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(fieldBox.x);
        await count(product.name).fill('100000');
        expect(
          await count(product.name).evaluate((node) => node.scrollWidth <= node.clientWidth),
        ).toBe(true);
        await count('Serum').fill('0');
        await button(card, t.products.stocktakeSave).click();
        await expect(count('Serum')).toHaveAccessibleDescription('! ' + t.error.generic);
        await count(product.name).fill('2');
        await expect(count('Serum')).toHaveAttribute('aria-invalid', 'true');
        await layout(card);
        await button(card, t.products.cancel).click();
        await page.getByRole('tab', { name: t.navigation.shopSettingsTab, exact: true }).click();
        await openImport(page, locale);
        await button(page, t.day.refresh + ': ' + t.shop.base.title).click();
        const status = page.getByRole('group', { name: t.shop.base.title });
        await expect(status).toContainText(t.shop.base.off);
        await expect(status.getByRole('heading')).toHaveAccessibleDescription(t.shop.base.off);
        await expect(status.getByRole('button')).toHaveCount(0);
        await layout(status);
      });
    });
  }
}

test('revoked shop access blocks reads from a stale menu', async ({ page }) => {
  const t = DICTIONARIES.pl;
  await installAuditSession(page, 'staff', { manageShop: true });
  await page.goto(url());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  const open = button(page, t.businessMenu.orders.title);
  await expect(open).toBeVisible();
  await page.route('**/organizations/org/permissions', (route) =>
    route.fulfill({
      json: { me: { role: 'staff', permissions: { manageShop: false, frontDesk: false } } },
    }),
  );
  const reads: string[] = [];
  await page.route(base + '/shop/**', (route) => {
    reads.push(route.request().url());
    return route.fulfill({ json: { orders: [] } });
  });
  await open.click();
  await expect(page.getByRole('alert')).toHaveText(t.error.generic);
  await expect(button(page, t.businessMenu.orders.tabOpen)).toHaveCount(0);
  expect(reads).toEqual([]);
});
