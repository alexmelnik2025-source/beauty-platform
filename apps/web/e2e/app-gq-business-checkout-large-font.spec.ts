import { expect, test, type Locator, type Page } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';
import { visitCheckout } from './visit-checkout';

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
  const overflow = await control.evaluate((el) => {
    const range = document.createRange();
    const box = el.getBoundingClientRect();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        if (
          line.left < box.left - 1 ||
          line.right > box.right + 1 ||
          line.top < box.top - 1 ||
          line.bottom > box.bottom + 1
        )
          return node.textContent;
      }
    }
    return null;
  });
  expect(overflow).toBeNull();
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
  autoCompletedAt: date + 'T11:00:00Z',
  paidBonusGrosze: 2000,
};
async function openVisit(
  page: Page,
  visit: Omit<typeof appointment, 'autoCompletedAt'> & { autoCompletedAt: string | null },
) {
  const base = '**' + auditBase;
  const path = base + '/appointments/visit';
  await page.route(base + '/calendar?*', (r) =>
    r.fulfill({
      json: {
        from: date,
        location: { timezone: 'Europe/Warsaw', currency: 'PLN' },
        staff: [],
        appointments: [visit],
      },
    }),
  );
  await page.route(path, (r) => r.fulfill({ json: visit }));
  await page.route(path + '/photos', (r) => r.fulfill({ json: { items: [] } }));
  await page.route(path + '/products', (r) => r.fulfill({ json: { sales: [], totalGrosze: 0 } }));
  await page.route(base + '/products', (r) => r.fulfill({ json: { products: [] } }));
  await page.route(path + '/reservations', (r) =>
    r.fulfill({
      json: {
        reservations: [
          {
            id: 'jar',
            status: 'reserved',
            name: 'Pomada modelująca',
            quantity: 2,
            totalGrosze: 5000,
          },
        ],
        toHandGrosze: 5000,
      },
    }),
  );

  await openLarge(page);
  await page.getByRole('button', { name: /Ewa · Combo/ }).click();
}
test('visit payment, reserved products and long coupon and voucher codes fit at 200%', async ({
  page,
}) => {
  const path = '**' + auditBase + '/appointments/visit';
  await page.route(path + '/coupons', (r) =>
    r.fulfill({
      json: {
        tier: null,
        applied: [],
        available: [
          { id: 'coupon', name: 'Rabat', code: 'DM25', discountGrosze: 500, problem: null },
        ],
      },
    }),
  );
  await page.route(path + '/gift-voucher-payments', (r) =>
    r.fulfill({ json: { payments: [], totalGrosze: 0 } }),
  );
  await openVisit(page, { ...appointment, autoCompletedAt: null, paidBonusGrosze: 0 });
  await expectAuditTextFits(page.getByTestId('visit-to-hand'));
  const coupon = page.getByRole('textbox', { name: pl.visit.coupons.code, exact: true });
  await fits(button(page, pl.visit.coupons.useCode));
  for (const field of [coupon, page.getByTestId('visit-voucher-code')]) {
    if (field !== coupon) {
      const checkout = visitCheckout(page);
      await fits(checkout.open);
      await checkout.open.click();
      for (const method of ['cash', 'card', 'transfer', 'other', 'mixed', 'voucher'] as const) {
        await fits(checkout.method(method));
        await checkout.method(method).click();
        await expect(checkout.method(method)).toHaveAttribute('aria-pressed', 'true');
      }
      await fits(checkout.voucher);
      await checkout.voucher.click();
    }
    await field.fill('ABCDEFGHIJKLMNOPQRSTUVWX');
    await fits(field);
    expect(
      await field.evaluate(
        (el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1,
      ),
    ).toBe(true);
  }
  await fits(button(page, pl.vouchers.pay));
});
test('checkout keeps tips, payment and payout controls inside the screen at 200%', async ({
  page,
}) => {
  await openVisit(page, appointment);
  await visitCheckout(page).open.click();
  await fits(button(page, pl.visit.close));
  await fits(page.getByText('Combo', { exact: true }));
  await fits(button(page, pl.checkout.custom));
  const tip = button(page, '10%');
  await fits(tip);
  await tip.click();
  const card = button(page, 'Karta · terminal');
  await fits(card);
  await card.click();
  const payout = button(page, 'Tak, teraz');
  await fits(payout);
  await payout.click();
  const pay = page.getByRole('button', { name: /200,00.*Rozlicz/ });
  await fits(pay);
  await expect(pay).toBeEnabled();
});
test('cash and card counts and confirmation fit at 200%', async ({ page }) => {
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
  const report = {
    date: '2026-12-15',
    currency: 'PLN',
    expectedCashGrosze: 1000,
    visitsCashGrosze: 1000,
    visitsProductsGrosze: 0,
    visitsVoucherGrosze: 0,
    vouchersCashGrosze: 0,
    cashInGrosze: 0,
    cashOutGrosze: 0,
    otherPayments: [
      {
        method: 'card',
        totalGrosze: 10000,
        visitsGrosze: 10000,
        productsGrosze: 0,
        vouchersGrosze: 0,
        visits: 1,
        vouchers: 0,
      },
    ],
    movements: [],
    unclosedDay: null,
  };
  const base = '**' + auditBase;
  const side = { countedGrosze: 10000, expectedGrosze: 10000, differenceGrosze: 0, warning: false };
  await page.route(base + '/till-check?*', (route) =>
    route.fulfill({
      json: {
        date,
        currency: 'PLN',
        thresholdGrosze: 1000,
        card: side,
        cash: { ...side, countedGrosze: 1000, expectedGrosze: 1000 },
        week: {
          from: date,
          to: date,
          countedDays: 1,
          warningDays: 0,
          cashDifferenceGrosze: 0,
          cardDifferenceGrosze: 0,
        },
      },
    }),
  );
  let closed = false;
  await page.route(base + '/reports/till-close*', (route) => {
    if (route.request().method() === 'PUT') closed = true;
    return route.fulfill({
      json: {
        ...report,
        close: closed
          ? {
              expectedCashGrosze: 1000,
              countedCashGrosze: 1000,
              differenceGrosze: 0,
              note: null,
              nonCashChecked: true,
              closedByName: 'Anna',
              closedAt: date + 'T12:00:00Z',
            }
          : null,
      },
    });
  });
  await openLarge(page);
  await page.getByTestId('calendar-summary-action').click();
  const till = page.getByTestId('till');
  const open = page.getByRole('button', { name: pl.day.tillClose, exact: true });
  await fits(open);
  await open.click();
  // Opening the form scrolls to it on the next frame.
  const scroll = page.getByTestId('day-summary-scroll');
  await expect(till.getByTestId('till-close-form')).toBeVisible();
  await expect
    .poll(() => scroll.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
    .toBeLessThan(2);
  const name = fill(pl.day.tillCounted, { currency: 'zł' });
  await fits(till.getByText(name, { exact: true }));
  const field = till.getByRole('textbox', { name, exact: true });
  await fits(field);
  await field.fill('10');
  await expect(field).toHaveValue('10');

  const terminal = till.getByRole('textbox', { name: pl.tillCheck.card });
  await fits(terminal);
  await terminal.fill('100');
  await expect(terminal).toHaveValue('100');
  const check = page.getByTestId('till-noncash-check');
  await check.click();
  await expect(check).toHaveAttribute('aria-checked', 'true');
  await fits(check);
  const save = button(page, pl.day.tillSave);
  await fits(save);
  await expectAuditTextFits(page.getByTestId('till-close-form'));
  await save.click();
  await expectAuditTextFits(page.getByTestId('till-check'));
  await fits(button(page, pl.day.tillRecount));
});

test('day settlement keeps method labels and voucher action readable at 200%', async ({ page }) => {
  const base = '**' + auditBase;
  await page.route(base + '/reports/settlement?*', (r) =>
    r.fulfill({
      json: {
        date,
        scope: 'location',
        controlled: true,
        servicesGrosze: 10000,
        productsGrosze: 0,
        staff: [
          {
            id: 'anna',
            name: 'Anna',
            snapshot: 'a'.repeat(64),
            settled: false,
            missing: 1,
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
                version: 2,
                amountGrosze: 10000,
                dueGrosze: 10000,
                bonusGrosze: 0,
                voucherGrosze: 0,
                tipGrosze: 0,
                tipPaidOut: false,
                paid: false,
                marked: false,
                completed: true,
                method: null,
              },
            ],
          },
        ],
      },
    }),
  );

  await page.route(base + '/reports/till-close?*', (r) =>
    r.fulfill({ json: { date, controlled: true, expectedCashGrosze: 0, close: null } }),
  );
  await page.route(base + '/appointments/one/gift-voucher-balance/*', (r) =>
    r.fulfill({ json: { balanceGrosze: 10000, validUntil: null, status: 'active' } }),
  );
  await openLarge(page);
  await page.getByTestId('calendar-summary-action').click();
  await button(page, pl.day.tillClose).click();
  const cover = button(page, fill(pl.accounting.cover, { name: 'Anna' }));
  await fits(cover);
  await cover.click();
  const voucher = button(page, pl.checkout.voucher);
  await fits(voucher);
  await voucher.click();
  const code = page.getByLabel(pl.checkout.code, { exact: true });
  await fits(code);
  await code.fill('GOOD1234');
  const pay = page.getByRole('button', { name: new RegExp('^' + pl.checkout.settle + ' · ') });
  await fits(pay);
  await expect(pay).toBeEnabled();
});
