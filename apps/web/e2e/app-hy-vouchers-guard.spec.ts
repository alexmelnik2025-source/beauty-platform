import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import type { CancellationGuard, GiftVoucher } from '../../mobile-business/src/api';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { voucherLine } from '../../mobile-business/src/vouchers';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

const v = pl.vouchers;
const g = pl.guard;
const vouchers = '**' + auditBase + '/gift-vouchers';
const guard = '**' + auditBase + '/cancellation-guard';
const voucher: GiftVoucher = {
  id: 'gift',
  code: 'HY123456',
  status: 'active',
  amountGrosze: 4950,
  balanceGrosze: 4950,
  recipient: null,
  note: null,
  validUntil: '2026-12-03',
  soldDate: '2026-12-02',
  paymentMethod: null,
  soldByName: null,
  cancelledAt: null,
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
async function doubleTap(control: Locator) {
  await control.evaluate((element: HTMLElement) => {
    element.click();
    element.click();
  });
}

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

async function open(page: Page, section: string) {
  await page.goto(app.url);
  await openBusinessMenu(page, section);
  await scaleAuditText(page, page.getByRole('heading', { name: section, exact: true }));
}

test('invalid voucher amounts stay local, a past expiry points to the date, and one corrected sale is sent', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const writes: Route[] = [];
  await page.route(vouchers, (route) => {
    if (route.request().method() === 'POST') {
      writes.push(route);
      return;
    }
    return route.fulfill({
      json: {
        vouchers: [],
        activeBalanceGrosze: 0,
        expiringSoon: { count: 0, balanceGrosze: 0, until: '2027-01-02' },
      },
    });
  });
  await open(page, v.open);
  await button(page, v.newTitle).click();
  const amount = field(page, v.amount);
  const sell = button(page, v.sell);
  for (const invalid of ['0', '100000,01']) {
    await amount.fill(invalid);
    await sell.click();
    await expect(amount).toHaveAccessibleDescription('! ' + v.wrongAmount);
    await expectAuditTextFits(page.getByRole('alert'));
  }
  expect(writes).toHaveLength(0);
  await amount.fill('49,50');
  const date = field(page, v.validUntilField);
  await date.fill('2026-12-02');
  await sell.click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]!.request().postDataJSON()).toMatchObject({
    amountGrosze: 4950,
    validUntil: '2026-12-02',
  });
  await writes[0]!.fulfill({ status: 400, json: { error: { code: 'VOUCHER_DATE_PAST' } } });
  await expect(date).toHaveAccessibleDescription('! ' + v.errorDatePast);
  await expectAuditTextFits(page.getByRole('alert'));
  await expect(amount).toHaveValue('49,50');
  await date.fill('2026-12-03');
  await doubleTap(sell);
  await expect.poll(() => writes.length).toBe(2);
  await expect(sell).toBeDisabled();
  expect(writes[1]!.request().postDataJSON()).toMatchObject({
    amountGrosze: 4950,
    validUntil: voucher.validUntil,
  });
  await writes[1]!.fulfill({ status: 201, json: voucher });
  await expect(page.getByRole('status')).toHaveText(fill(v.sold, { code: voucher.code }));
  await expect(amount).toHaveValue('');
  expect(writes).toHaveLength(2);
});

for (const status of ['used', 'expired'] as const) {
  test(
    'a voucher that became ' + status + ' while open cannot be charged again',
    async ({ page }) => {
      await installAuditSession(page, 'staff');
      const reads: Route[] = [];
      const payments: Route[] = [];
      await page.route(vouchers + '/code/' + voucher.code, (route) => {
        reads.push(route);
      });
      await page.route(vouchers + '/gift/redeem', (route) => {
        payments.push(route);
      });
      await open(page, v.open);
      await field(page, v.code).fill(voucher.code);
      await button(page, v.check).click();
      await expect.poll(() => reads.length).toBe(1);
      await reads[0]!.fulfill({ json: { voucher, uses: [] } });
      const pay = button(page, v.pay);
      await field(page, v.payAmount).fill('0,01');
      await doubleTap(pay);
      await expect.poll(() => payments.length).toBe(1);
      await expect(pay).toBeDisabled();
      expect(payments[0]!.request().postDataJSON()).toEqual({ amountGrosze: 1 });
      await payments[0]!.fulfill({
        status: 409,
        json: {
          error: {
            code: status === 'used' ? 'VOUCHER_BALANCE' : 'VOUCHER_EXPIRED',
          },
        },
      });
      await expect.poll(() => reads.length).toBe(2);
      await expect(pay).toBeDisabled();
      await reads[1]!.fulfill({
        json: {
          voucher: {
            ...voucher,
            status,
            balanceGrosze: status === 'used' ? 0 : voucher.balanceGrosze,
          },
          uses: [],
        },
      });
      await expectAuditTextFits(
        page.getByText(
          voucher.code + ' · ' + (status === 'used' ? v.statusUsed : v.statusExpired),
          { exact: true },
        ),
      );
      await expect(pay).toHaveCount(0);
      await expect(field(page, v.payAmount)).toHaveCount(0);
      expect(payments).toHaveLength(1);
    },
  );
}

test('a smaller balance keeps the payment editable after the card refreshes', async ({ page }) => {
  await installAuditSession(page, 'staff');
  const remaining = { ...voucher, balanceGrosze: 1 };
  let current = voucher;
  const amounts: number[] = [];
  await page.route(vouchers + '/code/' + voucher.code, (route) =>
    route.fulfill({ json: { voucher: current, uses: [] } }),
  );
  await page.route(vouchers + '/gift/redeem', (route) => {
    amounts.push(route.request().postDataJSON().amountGrosze);
    if (amounts.length === 1) {
      current = remaining;
      return route.fulfill({ status: 409, json: { error: { code: 'VOUCHER_BALANCE' } } });
    }
    current = { ...current, balanceGrosze: 0, status: 'used' };
    return route.fulfill({ json: { voucher: current, uses: [] } });
  });

  await open(page, v.open);
  await field(page, v.code).fill(voucher.code);
  await button(page, v.check).click();
  const amount = field(page, v.payAmount);
  const pay = button(page, v.pay);
  await amount.fill('49,50');
  await pay.click();
  await expect(amount).toHaveAccessibleDescription('! ' + v.errorBalance);
  await expect(
    page.getByText(voucherLine(remaining, pl, 'PLN', 'pl'), { exact: true }),
  ).toBeVisible();
  await expect(amount).toHaveValue('49,50');
  await amount.fill('0,01');
  await doubleTap(pay);
  await expect(page.getByText(voucher.code + ' · ' + v.statusUsed, { exact: true })).toBeVisible();
  await expect(pay).toHaveCount(0);
  expect(amounts).toEqual([4950, 1]);
});

test('guard errors stay beside the time fields and one save preserves the 36-hour period', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const settings: CancellationGuard = {
    enabled: true,
    maxChanges: 3,
    windowHours: 36,
    lateCancelMinutes: 120,
    maxNoShows: 2,
    version: 5,
    action: 'approval',
  };
  const writes: Route[] = [];
  await page.route(guard + '/clients', (route) =>
    route.fulfill({ json: { currency: 'PLN', items: [] } }),
  );
  await page.route(guard, (route) => {
    if (route.request().method() === 'PUT') {
      writes.push(route);
      return;
    }
    return route.fulfill({ json: settings });
  });
  await open(page, g.open);
  await button(page, g.rulesChange).click();
  const days = field(page, g.windowDays);
  const minutes = field(page, g.lateMinutes);
  const save = button(page, g.rulesSave);
  await days.fill('366');
  await save.click();
  await expect(days).toHaveAccessibleDescription('! ' + g.problem.windowDays);
  await expectAuditTextFits(page.getByRole('alert'));
  await days.fill('2');
  await minutes.fill('10081');
  await save.click();
  await expect(minutes).toHaveAccessibleDescription('! ' + g.problem.lateMinutes);
  await expectAuditTextFits(page.getByRole('alert'));
  expect(writes).toHaveLength(0);
  await minutes.fill('10080');
  const prepay = page.getByRole('radio', { name: g.actions.prepay, exact: true });
  await expectAuditTextFits(prepay);
  await prepay.click();
  await doubleTap(save);
  await expect.poll(() => writes.length).toBe(1);
  await expect(save).toBeDisabled();
  const expected = { ...settings, action: 'prepay', lateCancelMinutes: 10080 };
  expect(writes[0]!.request().postDataJSON()).toEqual(expected);
  await writes[0]!.fulfill({ json: { ...expected, version: 6 } });
  await expect(page.getByText(g.rulesSaved, { exact: true })).toBeVisible();
  await expectAuditTextFits(
    page.getByText(fill(g.ruleChangesHours, { n: '3', period: '36' }), { exact: false }),
  );
  expect(writes).toHaveLength(1);
});
