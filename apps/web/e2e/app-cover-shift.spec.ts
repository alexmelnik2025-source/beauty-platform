import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

const url = useAuditPreview();
const t = DICTIONARIES.ru;
const w = t.accounting;
const date = '2026-12-17';
const base = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};
test.use({
  locale: 'ru-RU',
  hasTouch: true,
  isMobile: true,
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
});

/** Alexandr's day: Jan's visit is paid, Adam's is not and he has a paste put aside. */
async function open(page: Page, refuse = false) {
  await page.clock.setFixedTime(new Date(date + 'T19:00:00Z'));
  await installAuditSession(page, 'owner');
  const state = { paid: false, handed: false, finished: [] as object[], paidTotal: 0 };
  const price = () => 10000 + (state.handed ? 10500 : 0);
  const visit = (id: string, customer: string, amount: number, paid: boolean) => ({
    id,
    time: id === 'jan' ? '10:00' : '11:00',
    customer,
    version: 1,
    amountGrosze: amount,
    dueGrosze: amount,
    bonusGrosze: 0,
    voucherGrosze: 0,
    tipGrosze: 0,
    tipPaidOut: false,
    paid,
    marked: paid,
    completed: true,
    method: paid ? 'cash' : null,
  });
  await page.route(base + '/reports/settlement?*', (r) =>
    r.fulfill({
      json: {
        date,
        scope: 'location',
        controlled: true,
        countCash: false,
        servicesGrosze: 20000,
        productsGrosze: 0,
        staff: [
          {
            id: 'alexandr',
            name: 'Alexandr',
            snapshot: (state.paid ? 'b' : 'a').repeat(64),
            settled: state.finished.length > 0,
            missing: state.paid ? 0 : 1,
            clients: 2,
            totalGrosze: 20000,
            cashGrosze: 10000 + (state.paid ? price() : 0),
            cardGrosze: 0,
            tipsOutGrosze: 0,
            visits: [visit('jan', 'Ян', 10000, true), visit('adam', 'Адам', price(), state.paid)],
          },
        ],
      },
    }),
  );
  await page.route(base + '/reports/settlement', (r) => {
    if (refuse) {
      refuse = false;
      return r.fulfill({ status: 409, json: { error: { code: 'SETTLEMENT_CHANGED' } } });
    }
    state.finished.push(r.request().postDataJSON());
    return r.fulfill({ json: {} });
  });
  await page.route(base + '/reports/till-close?*', (r) =>
    r.fulfill({ json: { date, controlled: false, expectedCashGrosze: 0, close: null } }),
  );
  const row = () => ({
    id: 'paste',
    productId: 'p',
    productActive: true,
    name: 'Паста для укладки',
    quantity: 1,
    unitPriceGrosze: 10500,
    totalGrosze: 10500,
    status: state.handed ? 'handed' : 'reserved',
  });
  await page.route(base + '/shop/reservations?status=open', (r) =>
    r.fulfill({
      json: {
        currency: 'PLN',
        openCount: state.handed ? 0 : 1,
        orders: state.handed ? [] : [{ ...row(), appointmentId: 'adam', canHandOver: true }],
      },
    }),
  );
  await page.route(base + '/appointments/adam/reservations', (r) =>
    r.fulfill({ json: { reservations: [row()], toHandGrosze: state.handed ? 0 : 10500 } }),
  );
  await page.route(base + '/appointments/adam/reservations/paste/hand-over', (r) => {
    state.handed = true;
    return r.fulfill({ json: { reservations: [row()], toHandGrosze: 0 } });
  });
  await page.route(base + '/appointments/adam/payment', (r) => {
    state.paidTotal = r.request().postDataJSON().checkout.totalGrosze;
    state.paid = true;
    return r.fulfill({ json: { id: 'adam', version: 2 } });
  });
  await page.goto(url());
  await page.getByTestId('calendar-summary-action').click();
  await button(page, w.summary + ' · 17.12').click();
  await button(page, fill(w.cover, { name: 'Alexandr' })).click();
  return state;
}

test('the last payment finishes the shift of a covered specialist', async ({ page }) => {
  const state = await open(page);
  // The paste is put aside: hand it over first, then the sum has it.
  const paste = page.getByTestId('visit-to-hand');
  await expect(paste).toContainText('Паста для укладки');
  await shot(page, 'cover-1');
  await button(page, fill(t.products.toHandGiveFor, { name: 'Паста для укладки' })).click();
  await button(page, t.businessMenu.orders.confirmHand).click();
  await expect(paste).toHaveCount(0);
  await button(page, t.visit.paymentMethods.cash).last().click();
  await page
    .getByRole('button', { name: new RegExp('^' + t.checkout.settle + ' · 205,00\\s*zł$') })
    .click();
  await expect(button(page, w.finished)).toBeDisabled();
  await shot(page, 'cover-2');
  expect(state.paidTotal).toBe(20500);
  expect(state.finished).toMatchObject([{ staffId: 'alexandr', snapshot: 'b'.repeat(64) }]);
  await button(page, t.visit.back).click();
  await expect(page.getByText(w.done, { exact: true })).toBeVisible();
  await expect(page.getByText(w.pending, { exact: true })).toHaveCount(0);
});

test('a refused finish keeps the payment and can be repeated by hand', async ({ page }) => {
  const state = await open(page, true);
  await button(page, t.visit.paymentMethods.cash).last().click();
  await page
    .getByRole('button', { name: new RegExp('^' + t.checkout.settle + ' · 100,00\\s*zł$') })
    .click();
  await expect(page.getByRole('alert')).toBeVisible();
  expect(state.paid).toBe(true);
  await button(page, t.day.refresh).click();
  await button(page, w.finish).click();
  await expect(page.getByText(w.done, { exact: true })).toBeVisible();
  expect(state.finished).toHaveLength(1);
});
