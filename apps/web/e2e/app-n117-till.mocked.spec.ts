import { expect, test } from '@playwright/test';
import type { TillClose } from '../../mobile-business/src/api';
import { formatPrice } from '../../mobile-business/src/day';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  salon,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const date = '2026-12-15';
const now = date + 'T18:00:00Z';

// Same receipts as N117 in k01-day-money, after the 33.33 cash refund.
const cash = 6002;
const card = 6804;
const blik = 5137;
const voucher = 2003;
const bonus = 1201;
const payment = (method: 'card' | 'blik', amount: number) => ({
  method,
  visits: 1,
  visitsGrosze: amount,
  productsGrosze: 0,
  vouchers: 0,
  vouchersGrosze: 0,
  totalGrosze: amount,
});

for (const locale of ['pl', 'de'] as const) {
  for (const width of [320, 390]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test.describe(`N117 ${locale} ${width} ${colorScheme}`, () => {
        test.use({ locale, colorScheme, viewport: { width, height: 844 }, isMobile: true });
        test('owner checks the payment breakdown and closes the till to the grosz', async ({
          page,
        }) => {
          const t = DICTIONARIES[locale];
          const money = (amount: number) => formatPrice(amount, 'PLN', locale);
          await page.clock.setFixedTime(new Date(now));
          await installAuditSession(page, 'owner');
          const reports = '**' + auditBase + '/reports';
          await page.route(reports + '?*', (route) =>
            route.fulfill({
              json: {
                from: date,
                to: date,
                location: salon,
                scope: 'location',
                totals: { completed: 3, paid: 3, revenueGrosze: 21147 },
                payments: [
                  { method: 'cash', paid: 1, revenueGrosze: cash },
                  { method: 'card', paid: 1, revenueGrosze: card },
                  { method: 'blik', paid: 1, revenueGrosze: blik },
                  { method: 'other', paid: 1, revenueGrosze: voucher },
                ],
                bonusPayment: { paid: 1, serviceGrosze: bonus, productsGrosze: 0 },
                tips: { totalGrosze: 0 },
              },
            }),
          );
          const report: TillClose = {
            date,
            currency: 'PLN',
            expectedCashGrosze: cash,
            visitsCashGrosze: cash,
            visitsProductsGrosze: 0,
            visitsVoucherGrosze: voucher,
            bonusesGrosze: bonus,
            vouchersCashGrosze: 0,
            cashInGrosze: 0,
            cashOutGrosze: 0,
            otherPayments: [payment('card', card), payment('blik', blik)],
            movements: [],
            close: null,
            unclosedDay: null,
          };
          const saves: unknown[] = [];
          await page.route(reports + '/till-close*', (route) => {
            if (route.request().method() === 'PUT') {
              const input = route.request().postDataJSON();
              saves.push(input);
              report.close = {
                countedCashGrosze: input.countedCashGrosze,
                expectedCashGrosze: cash,
                differenceGrosze: input.countedCashGrosze - cash,
                nonCashChecked: input.nonCashChecked,
                note: null,
                closedAt: now,
                closedByName: 'Ada',
              };
            }
            return route.fulfill({ json: report });
          });
          await page.goto(preview());
          await page.getByTestId('calendar-summary-action').click();
          const till = page.getByTestId('till');
          const methods = t.visit.paymentMethods;
          for (const [label, amount] of [
            [methods.card, card],
            [methods.blik, blik],
            [methods.bonusy, bonus],
          ] as const) {
            await expect(till.getByTestId('till-other')).toContainText(label + ' ' + money(amount));
          }
          await page.getByRole('button', { name: t.day.tillClose, exact: true }).click();
          const form = till.getByTestId('till-close-form');
          await expect(form).toContainText(fill(t.day.tillExpected, { sum: money(cash) }));
          await expect(form).toContainText(fill(t.day.tillVisitsVouchers, { sum: money(voucher) }));
          await form.getByLabel(fill(t.day.tillCounted, { currency: 'zł' })).fill('60,02');
          await form.getByRole('checkbox', { name: t.day.tillNonCashChecked }).click();
          await expectAuditTextFits(form);
          await form.getByRole('button', { name: t.day.tillSave, exact: true }).click();
          await expect(till.getByTestId('till-diff')).toHaveText(t.day.tillMatches);
          expect(saves).toEqual([
            {
              date,
              countedCashGrosze: cash,
              nonCashChecked: true,
              expectedClosedAt: null,
              note: null,
            },
          ]);
        });
      });
    }
  }
}
