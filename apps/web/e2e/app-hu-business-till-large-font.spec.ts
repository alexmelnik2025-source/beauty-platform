import { PAYMENT_METHODS } from '../../mobile-business/src/payment';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00Z'));
});
async function openLarge(page: Page) {
  await openAuditSalon(page, url());
  const sample = tab(page, pl.navigation.calendar).getByText(pl.navigation.calendar);
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
}

async function fits(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(control);
}
const date = '2026-12-15';
const appointment = {
  id: 'visit',
  version: 2,
  date,
  time: '11:00',
  start: date + 'T10:00:00Z',
  end: date + 'T10:30:00Z',
  durationMinutes: 30,
  service: { id: 'cut', name: 'Combo', priceGrosze: 20000, durationMinutes: 30 },
  priceGrosze: 20000,
  discountGrosze: 0,
  staff: { id: 'staff', displayName: 'Anna' },
  customer: { id: 'ewa', name: 'Ewa' },
  status: 'completed',
  paidAt: null,
  tipGrosze: 0,
  autoCompletedAt: null,
  paidBonusGrosze: 0,
};
test('visit payment methods, voucher history and validation fit at 320px and 200%', async ({
  page,
}) => {
  const base = '**' + auditBase;
  const path = base + '/appointments/visit';
  await page.route(base + '/calendar?*', (r) =>
    r.fulfill({
      json: {
        from: date,
        location: { timezone: 'Europe/Warsaw', currency: 'PLN' },
        staff: [],
        appointments: [appointment],
      },
    }),
  );
  await page.route(path, (r) => r.fulfill({ json: appointment }));
  await page.route(path + '/photos', (r) => r.fulfill({ json: { items: [] } }));
  await page.route(path + '/products', (r) => r.fulfill({ json: { sales: [], totalGrosze: 0 } }));
  await page.route(base + '/products', (r) => r.fulfill({ json: { products: [] } }));

  await page.route(path + '/reservations', (r) =>
    r.fulfill({ json: { reservations: [], toHandGrosze: 0 } }),
  );
  await page.route(path + '/coupons', (r) =>
    r.fulfill({ json: { tier: null, applied: [], available: [] } }),
  );
  await page.route(path + '/gift-voucher-payments', (r) =>
    r.fulfill({
      json: {
        payments: [
          {
            id: 'one',
            code: 'ABCDEFGH',
            time: '11:15',
            byName: 'Aleksandra Kowalska',
            amountGrosze: 1234,
          },
        ],
        totalGrosze: 1234,
      },
    }),
  );
  await openLarge(page);
  await page.getByRole('button', { name: /Ewa · Combo/ }).click();
  for (const label of [pl.visit.markPaid, pl.checkout.settle]) {
    const action = button(page, label);
    await expect
      .poll(() =>
        action.getByText(label, { exact: true }).evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return range.getClientRects().length;
        }),
      )
      .toBe(1);
    await fits(action);
    await action.click({ trial: true });
  }
  for (const method of PAYMENT_METHODS) {
    const name = pl.visit.paymentMethods[method];
    const radio = page.getByRole('radio', { name, exact: true });
    await fits(radio);
    await radio.click();
    await expect(radio).toHaveAttribute('aria-checked', 'true');
  }
  const section = page.getByTestId('visit-vouchers');
  await expect(section).toContainText('ABCD-EFGH');
  await expect(section).toContainText('187,66');
  await expectAuditTextFits(section);
  await button(page, pl.vouchers.visitOpen).click();
  const code = page.getByTestId('visit-voucher-code');
  await page.setViewportSize({ width: 320, height: 460 });
  await code.fill('ABCDEFGH');
  const amount = page.getByTestId('visit-voucher-amount');
  await amount.fill('201');
  await fits(amount);
  const pay = button(page, pl.vouchers.pay);
  await fits(pay);
  await pay.click();
  await expect(amount).toBeFocused();
  await expect(amount).toHaveAttribute('aria-invalid', 'true');
  await expectAuditTextFits(section);
  await section.getByRole('button', { name: pl.clients.cancel, exact: true }).click();
  await expect(code).toBeHidden();
});
test('terminal warning and recount fit at 320px and 200%', async ({ page }) => {
  await page.route('**' + auditBase + '/reports?*', (route) =>
    route.fulfill({
      json: {
        from: '2026-12-15',
        to: '2026-12-15',
        location: { currency: 'PLN' },
        scope: 'location',
        totals: { completed: 1, paid: 1, revenueGrosze: 1000 },
        payments: [],
        tips: { totalGrosze: 0 },
      },
    }),
  );
  await page.route('**' + auditBase + '/reports/till-close?*', (route) =>
    route.fulfill({
      json: {
        date: '2026-12-15',
        currency: 'PLN',
        expectedCashGrosze: 1000,
        visitsCashGrosze: 1000,
        visitsProductsGrosze: 0,
        visitsVoucherGrosze: 0,
        vouchersCashGrosze: 0,
        cashInGrosze: 0,
        cashOutGrosze: 0,
        otherPayments: [],
        movements: [],
        close: {
          countedCashGrosze: 1000,
          expectedCashGrosze: 1000,
          differenceGrosze: 0,
          note: null,
          closedByName: 'Anna',
          closedAt: date + 'T12:00:00Z',
          nonCashChecked: false,
        },
        unclosedDay: null,
      },
    }),
  );

  await page.route('**' + auditBase + '/till-check?*', (r) =>
    r.fulfill({
      json: {
        date,
        currency: 'PLN',
        thresholdGrosze: 1000,
        cash: { warning: false, differenceGrosze: 0 },
        card: {
          countedGrosze: 12345678,
          expectedGrosze: 10000,
          differenceGrosze: 12335678,
          warning: true,
        },
        week: {
          from: '2026-12-14',
          to: date,
          cashDifferenceGrosze: 0,
          cardDifferenceGrosze: 12335678,
        },
      },
    }),
  );
  await openLarge(page);
  await page.getByTestId('calendar-summary-action').click();
  const check = page.getByTestId('till-check');
  await expect(check.getByRole('status')).toContainText('356,78');
  await expect(check).toContainText('14.12');
  await expectAuditTextFits(check);
  const recount = button(page, pl.day.tillRecount);
  await fits(recount);
  await recount.click();
  const field = page.getByLabel(pl.tillCheck.card + ' (PLN)', { exact: true });
  await fits(field);
  await field.fill('100,00');
  await expect(field).toHaveValue('100,00');
});
