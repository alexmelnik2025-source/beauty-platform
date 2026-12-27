import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill, LOCALES } from '../../mobile-business/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const date = '2026-12-17';
const base = '**' + auditBase;
for (const locale of LOCALES) {
  for (const width of [320, 390]) {
    test.describe(`Settlement ${locale} ${width}`, () => {
      test.use({ locale, viewport: { width, height: 800 }, isMobile: true });
      for (const role of ['staff', 'owner'] as const) {
        test(
          role + ' corrects a voucher and reconciles a single payment after connection loss',
          async ({ page }) => {
            const t = DICTIONARIES[locale],
              w = t.accounting;
            const own = role === 'staff';
            await page.clock.setFixedTime(new Date(date + 'T13:00:00Z'));
            await installAuditSession(page, role);
            if (own)
              await page.route(base, (r) =>
                r.fulfill({ json: { id: 'loc', controlledAccounting: true } }),
              );
            const codes: string[] = [];
            let settled = false;
            const counts: number[] = [];
            await page.route(base + '/reports/settlement', (r) => {
              settled = true;
              return r.fulfill({ json: {} });
            });
            await page.route(base + '/reports/till-close', (r) => {
              counts.push(r.request().postDataJSON().countedCashGrosze);
              if (counts.length === 1)
                return r.fulfill({ status: 400, json: { error: { code: 'VALIDATION_ERROR' } } });
              return r.fulfill({
                json: {
                  date,
                  controlled: true,
                  expectedCashGrosze: 0,
                  close: { closedByName: 'Anna' },
                },
              });
            });
            let paid = false,
              failTill = false;
            await page.route(base + '/reports/settlement?*', (r) =>
              r.fulfill({
                json: {
                  date,
                  scope: own ? 'own' : 'location',
                  controlled: true,
                  servicesGrosze: 10000,
                  productsGrosze: 0,
                  staff: [
                    {
                      id: 'anna',
                      name: 'Anna',
                      snapshot: 'a'.repeat(64),
                      settled,
                      missing: paid ? 0 : 1,
                      clients: 1,
                      totalGrosze: 10000,
                      cashGrosze: 0,
                      cardGrosze: 0,
                      tipsOutGrosze: 0,
                      visits: [
                        {
                          id: 'one',
                          time: '11:00',
                          customer: 'Adam',
                          version: paid ? 2 : 1,
                          amountGrosze: 10000,
                          dueGrosze: paid ? 0 : 10000,
                          bonusGrosze: 0,
                          voucherGrosze: paid ? 10000 : 0,
                          tipGrosze: 0,
                          tipPaidOut: false,
                          paid,
                          marked: paid,
                          completed: true,
                          method: paid ? 'voucher' : null,
                        },
                      ],
                    },
                  ],
                },
              }),
            );
            await page.route(base + '/reports/till-close?*', (r) => {
              if (failTill) {
                failTill = false;
                return r.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } });
              }
              return r.fulfill({
                json: { date, controlled: true, expectedCashGrosze: 0, close: null },
              });
            });
            await page.route(base + '/appointments/one/gift-voucher-balance/*', (r) =>
              r.fulfill({ json: { balanceGrosze: 10000, validUntil: null, status: 'active' } }),
            );
            await page.route(base + '/appointments/one/payment', (r) => {
              const { voucherCode } = r.request().postDataJSON().checkout;
              codes.push(voucherCode);
              if (voucherCode === 'BADC1234')
                return r.fulfill({ status: 409, json: { error: { code: 'VOUCHER_BALANCE' } } });
              paid = true;
              if (own) return r.abort('connectionreset');
              failTill = true;
              return r.fulfill({ json: { id: 'one' } });
            });
            await page.goto(preview());
            await page.getByTestId('calendar-summary-action').click();
            const button = (name: string) => page.getByRole('button', { name, exact: true });
            const title = (own ? w.myDay : w.till) + ' · 17.12';
            await button(own ? title : t.day.tillClose).click();
            await enlargeText(page.getByRole('heading', { name: title }), width);
            const counted = page.getByLabel(w.counted, { exact: true }),
              fiscal = page.getByLabel(w.fiscal, { exact: true });
            if (!own) {
              await counted.fill('13,25');
              await fiscal.fill('100');
              await button(fill(w.cover, { name: 'Anna' })).click();
            }
            await button(t.checkout.voucher).click();
            const code = page.getByLabel(t.checkout.code, { exact: true });
            await code.fill('BADC1234');
            const pay = page.getByRole('button', {
              name: new RegExp('^' + t.checkout.settle + ' · '),
            });
            await pay.click();
            const alert = code.locator('..').getByRole('alert');
            await expect(alert).toContainText(t.checkout.invalidVoucher);
            await expectAuditTextFits(alert);
            await code.fill('GOOD1234');
            await expect(alert).toHaveCount(0);
            await expect(pay).toBeEnabled();
            await pay.evaluate((el: HTMLElement) => {
              el.click();
              el.click();
            });
            await expect(pay.locator('..')).toContainText(own ? t.error.network : t.error.generic);
            await expect(pay).toBeDisabled();
            await expect(button(t.checkout.voucher)).toBeDisabled();
            expect(codes).toEqual(['BADC1234', 'GOOD1234']);
            await button(t.day.refresh).click();
            await expect(button(w.finish)).toBeEnabled();
            await expect(pay).toHaveCount(0);
            if (!own) {
              await button(w.finish).click();
              await expect(counted).toHaveValue('13,25');
              await expect(fiscal).toHaveValue('100');
              const close = button(t.day.tillClose);
              await close.click();
              await expect(page.getByText(t.error.generic, { exact: true })).toBeVisible();
              await counted.fill('14');
              await expect(close).toBeEnabled();
              await close.click();
              await expect(button(t.day.tillClosed)).toBeDisabled();
              expect(counts).toEqual([1325, 1400]);
            }
            expect(codes).toEqual(['BADC1234', 'GOOD1234']);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
          },
        );
      }
    });
  }
}
