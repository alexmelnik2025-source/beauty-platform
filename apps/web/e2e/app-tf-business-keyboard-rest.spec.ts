import { ru } from '../../mobile-business/src/locales/ru';
import { expect, test, type Page } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';
import { openStock } from './shop-screens';

const url = useAuditPreview();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
test.use({ isMobile: true, locale: 'pl-PL' });

async function keyboard(page: Page, label: string, action: string, value: string, code = false) {
  const field = page.getByLabel(label, { exact: true });
  const save = button(page, action);
  const size = () => field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  expect(await size()).toBeCloseTo(normal * 1.3, 1);
  expect(await page.evaluate(() => innerWidth)).toBe(page.viewportSize()!.width);
  if (!code) await expect(field).not.toBeFocused();
  await field.fill(value);
  // Simulate the space left by a docked phone keyboard.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 400 });
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport({ ratio: 1 });
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect
    .poll(async () => {
      const box = await field.boundingBox();
      const submit = await save.boundingBox();
      return box && submit && box.y + box.height <= submit.y;
    })
    .toBe(true);
  return field;
}

for (const width of [320, 390]) {
  test.describe(width + 'px at 130%', () => {
    test.use({ viewport: { width, height: 844 } });
    test('sign-in code', async ({ page }) => {
      const t = pl.signIn;
      await page.route('**/v1/auth/code', (route) => route.fulfill({ json: { channel: 'email' } }));
      await page.goto(url());
      await page.getByLabel(t.contact, { exact: true }).fill('owner@example.com');
      await button(page, t.sendCode).click();
      await keyboard(page, t.code, t.confirm, '123456', true);
    });
    test('guard rules', async ({ page }) => {
      await installAuditSession(page, 'owner');
      const g = pl.guard;
      const guard = '**' + auditBase + '/cancellation-guard';
      await page.route(guard, (route) =>
        route.fulfill({
          json: {
            enabled: true,
            maxChanges: 2,
            windowHours: 36,
            lateCancelMinutes: null,
            maxNoShows: 1,
            action: 'approval',
            version: 4,
          },
        }),
      );
      await page.route(guard + '/clients', (route) =>
        route.fulfill({ json: { currency: 'PLN', items: [] } }),
      );
      await page.goto(url());
      await openBusinessMenu(page, g.open);
      await button(page, g.rulesChange).click();
      const field = await keyboard(page, g.changes, g.rulesSave, '0');
      await button(page, g.rulesSave).click();
      await field.focus();
      await expect(page.getByText('! ' + g.problem.changes, { exact: true })).toBeInViewport({
        ratio: 1,
      });
      await expect(field).toBeInViewport({ ratio: 1 });
      await expect(button(page, g.rulesSave)).toBeInViewport({ ratio: 1 });
    });
    test('reply to review', async ({ page }) => {
      await installAuditSession(page, 'owner');
      const r = pl.reviews;
      await page.route('**' + auditBase + '/reviews', (route) =>
        route.fulfill({
          json: {
            items: [
              {
                id: 'one',
                rating: 5,
                text: 'Super',
                reply: null,
                staffName: 'Jan',
                customerName: 'Anna',
                serviceName: 'Broda',
                visitStartAt: '2026-12-01T10:00:00Z',
              },
            ],
            count: 1,
            average: 5,
            stars: [0, 0, 0, 0, 1],
            unanswered: 1,
            staff: [],
            services: [],
            enabled: false,
            nextBefore: null,
          },
        }),
      );
      await page.goto(url());
      await openBusinessMenu(page, r.open);
      await button(page, r.reply).click();
      await keyboard(page, r.replyLabel, r.replySave, 'Dziękujemy!');
    });
    test('close till', async ({ page }) => {
      const date = '2026-12-01';
      await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
      await installAuditSession(page, 'owner');
      const d = pl.day;
      await page.route('**' + auditBase + '/reports?*', (route) =>
        route.fulfill({
          json: {
            from: date,
            to: date,
            location: { currency: 'PLN' },
            scope: 'location',
            totals: { completed: 1, paid: 1, revenueGrosze: 100 },
            payments: [],
            tips: { totalGrosze: 0 },
          },
        }),
      );
      await page.route('**' + auditBase + '/reports/till-close?*', (route) =>
        route.fulfill({
          json: {
            date,
            currency: 'PLN',
            expectedCashGrosze: 100,
            visitsCashGrosze: 100,
            vouchersCashGrosze: 0,
            cashInGrosze: 0,
            cashOutGrosze: 0,
            otherPayments: [],
            movements: [],
            close: null,
            unclosedDay: null,
          },
        }),
      );
      await page.goto(url());
      await page.getByTestId('calendar-summary-action').click();
      await button(page, d.tillClose).click();
      await keyboard(page, fill(d.tillCounted, { currency: 'zł' }), d.tillSave, '1,345');
      await expect(page.getByText('! ' + d.tillInvalid, { exact: true })).toBeInViewport({
        ratio: 1,
      });
      await page.getByLabel(d.tillNote, { exact: true }).focus();
      await expect(page.getByLabel(d.tillNote, { exact: true })).toBeInViewport({ ratio: 1 });
      await expect(button(page, d.tillSave)).toBeInViewport({ ratio: 1 });
    });
    test('stocktake with multiple rows', async ({ page }) => {
      await installAuditSession(page, 'owner');
      const p = pl.products;
      const products = Array.from({ length: 15 }, (_, i) => ({
        id: String(i),
        name: 'Pomada ' + i,
        active: true,
        stockQuantity: 3,
        priceGrosze: 100,
        lowStockAt: null,
        barcode: null,
        supplier: null,
        catalogProductId: null,
        purchasePriceGrosze: null,
      }));
      await page.route('**' + auditBase + '/products', (route) =>
        route.fulfill({ json: { products, sold30Days: [], reserved: [] } }),
      );
      await page.goto(url());
      await page.getByRole('tab', { name: 'Sklep', exact: true }).click();
      await openStock(page);
      await button(page, p.stocktake).click();
      const field = await keyboard(
        page,
        fill(p.stocktakeCount, { name: 'Pomada 4' }),
        p.stocktakeSave,
        '5',
      );
      await expect(button(page, p.stocktakeSave)).toBeEnabled();
      await field.fill('-1');
      await expect(page.getByTestId('stocktake').getByRole('alert')).toBeInViewport({ ratio: 1 });
      await expect(field).toBeInViewport({ ratio: 1 });
      await expect(button(page, p.stocktakeSave)).toBeDisabled();
      await expect(button(page, p.stocktakeSave)).toBeInViewport({ ratio: 1 });
      await page.setViewportSize({ width, height: 844 });
      await expect(
        page.getByTestId('stocktake').getByRole('button', { name: p.stocktakeSave }),
      ).toBeVisible();
    });
  });
}

test.describe('delivery with a wrapping error', () => {
  test.use({ locale: 'ru-RU', viewport: { width: 320, height: 844 } });
  test('keeps the quantity and error together as the row grows', async ({ page }) => {
    await installAuditSession(page, 'owner');
    const p = ru.products;
    const name = 'Professional UltraRestorativeColourProtectionConditioner for long hair';
    const supplier = 'Laboratorium Profesjonalnej Pielęgnacji Włosów i Skóry Głowy';
    const product = {
      id: 'one',
      name,
      supplier,
      active: true,
      stockQuantity: 0,
      priceGrosze: 9876543,
      lowStockAt: null,
      barcode: '5901234567893',
      catalogProductId: null,
      purchasePriceGrosze: null,
    };
    await page.route('**' + auditBase + '/products', (route) =>
      route.fulfill({ json: { products: [product], sold30Days: [], reserved: [] } }),
    );
    await page.goto(url());
    await page.getByRole('tab', { name: ru.shop.open, exact: true }).click();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
    await openStock(page);
    await button(page, p.delivery).click();
    const delivery = page.getByTestId('delivery');
    await delivery.getByRole('button', { name: supplier }).click();
    const field = delivery.getByRole('textbox', { name: fill(p.deliveryCame, { name }) });
    await field.clear();
    await field.evaluate((el) => el.scrollIntoView({ block: 'end' }));
    await field.fill('0');
    const error = delivery.getByRole('alert');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toHaveAccessibleDescription('! ' + p.deliveryInvalid);
    await expect(error).toHaveText('! ' + p.deliveryInvalid);
    const box = (await field.boundingBox())!;
    const gap = (await error.boundingBox())!.y - box.y - box.height;
    expect(gap).toBeGreaterThanOrEqual(-1);
    expect(gap).toBeLessThan(12);
    await page.setViewportSize({ width: 320, height: 400 });
    await expect(field).toBeFocused();
    await expect(field).toBeInViewport({ ratio: 1 });
    await expect(error).toBeInViewport({ ratio: 1 });
    await expect(button(page, fill(p.deliverySave, { n: '0' }))).toBeInViewport({ ratio: 1 });
  });
});
