import { expect, test } from '@playwright/test';
import { formatPrice } from '../../mobile-business/src/day';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { orderWords } from '../../mobile-business/src/voucherOrders';
import { installAuditSession } from './audit-business';
import { base, button, date, twice } from './n122-doubletap';

export function voucherScenarios(locale: 'pl' | 'de', url: () => string) {
  const t = DICTIONARIES[locale];
  test('collect voucher payment', async ({ page }) => {
    await installAuditSession(page, 'owner');
    const order = {
      id: 'o1',
      number: 4821,
      clientName: 'Adam Demo',
      amountGrosze: 20000,
      gift: false,
      date,
      time: '12:40',
      status: 'waiting',
    };
    const path = base + '/gift-voucher-orders';
    await page.route(base + '/gift-vouchers', (r) =>
      r.fulfill({
        json: {
          vouchers: [],
          activeBalanceGrosze: 0,
          expiringSoon: { until: date, count: 0, balanceGrosze: 0 },
        },
      }),
    );
    await page.route(path, (r) =>
      r.fulfill({ json: { currency: 'PLN', orders: order.status === 'waiting' ? [order] : [] } }),
    );
    await page.route(path + '/o1/pay', (r) => {
      order.status = 'paid';
      return r.fulfill({ json: order });
    });
    await page.goto(url());
    await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
    await button(page, t.vouchers.open).click();
    const w = orderWords[locale];
    await page.getByRole('button', { name: new RegExp('^' + w.take) }).click();
    await page.getByRole('radio', { name: 'BLIK', exact: true }).click();
    const write = await twice(button(page, fill(w.paid, { amount: '200 zł' })), path + '/o1/pay');
    expect(write.postDataJSON()).toEqual({ paymentMethod: 'blik' });
    await expect(page.getByRole('status')).toContainText('Adam Demo');
  });

  for (const sale of [true, false])
    test(sale ? 'sell voucher' : 'redeem voucher', async ({ page }) => {
      await installAuditSession(page, sale ? 'owner' : 'staff');
      const v = t.vouchers;
      const path = base + '/gift-vouchers';
      const voucher = {
        id: 'gift',
        code: 'ABCD1234',
        amountGrosze: 20000,
        balanceGrosze: 20000,
        status: 'active',
        soldDate: date,
        validUntil: null,
      };
      await page.route(path, (r) =>
        r.fulfill({
          json:
            r.request().method() === 'GET'
              ? {
                  vouchers: [],
                  activeBalanceGrosze: 0,
                  expiringSoon: { until: date, count: 0, balanceGrosze: 0 },
                }
              : voucher,
        }),
      );
      await page.route(path + '/code/' + voucher.code, (r) =>
        r.fulfill({ json: { voucher, uses: [] } }),
      );
      await page.route(path + '/gift/redeem', (r) =>
        r.fulfill({ json: { voucher: { ...voucher, balanceGrosze: 18750 }, uses: [] } }),
      );
      await page.goto(url());
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await button(page, v.open).click();
      if (sale) await button(page, v.newTitle).click();
      else {
        await page.getByRole('textbox', { name: v.code, exact: true }).fill(voucher.code);
        await button(page, v.check).click();
      }
      const amount = page.getByRole('textbox', {
        name: sale ? v.amount : v.payAmount,
        exact: true,
      });
      await amount.fill(sale ? '200' : '12,50');
      const write = await twice(
        button(page, sale ? v.sell : v.pay),
        sale ? path : path + '/gift/redeem',
      );
      expect(write.postDataJSON().amountGrosze).toBe(sale ? 20000 : 1250);
      expect(write.headers()['idempotency-key']).toBeTruthy();
    });

  test('reverse a voucher payment and cancel the voucher', async ({ page }) => {
    await installAuditSession(page, 'owner');
    const v = t.vouchers;
    const path = base + '/gift-vouchers';
    const voucher = {
      id: 'gift',
      code: 'ABCD1234',
      amountGrosze: 20000,
      balanceGrosze: 15000,
      status: 'active',
      soldDate: date,
      validUntil: null,
    };
    const use = {
      id: 'use',
      amountGrosze: 5000,
      date,
      time: '12:00',
      undoneDate: null as string | null,
    };
    await page.route(path, (r) =>
      r.fulfill({
        json: {
          vouchers: [voucher],
          activeBalanceGrosze: voucher.balanceGrosze,
          expiringSoon: { until: date, count: 0, balanceGrosze: 0 },
        },
      }),
    );
    await page.route(path + '/gift', (r) => r.fulfill({ json: { voucher, uses: [use] } }));
    const undo = path + '/gift/uses/use/undo';
    await page.route(undo, (r) => {
      voucher.balanceGrosze += use.amountGrosze;
      use.undoneDate = date;
      return r.fulfill({ json: { voucher, uses: [use] } });
    });
    await page.route(path + '/gift/cancel', (r) => {
      voucher.status = 'cancelled';
      return r.fulfill({ json: voucher });
    });
    await page.goto(url());
    await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
    await button(page, v.open).click();
    await button(page, v.show + ' ' + voucher.code).click();
    await button(page, v.undoUse + ' ' + formatPrice(use.amountGrosze, 'PLN', locale)).click();
    await twice(button(page, v.undoYes), undo);
    expect(voucher.balanceGrosze).toBe(20000);
    await button(page, v.cancel + ' ' + voucher.code).click();
    await twice(button(page, v.cancelYes), path + '/gift/cancel');
    await expect(
      page.getByText(fill(v.cancelled, { code: voucher.code }), { exact: true }),
    ).toBeVisible();
  });

  test('adjust bonus balance and cancel coupon', async ({ page }) => {
    const c = t.clients;
    const b = c.bonus;
    await installAuditSession(page, 'owner', { frontDesk: true });
    const org = '**/v1/organizations/org';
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
    const coupon = {
      id: 'one',
      name: 'Voucher',
      code: 'ABC123',
      status: 'active',
      version: 1,
      expiresAt: null,
    };
    const account = {
      customer: { id: client.id },
      balance: 5,
      lifetimeEarned: 5,
      coupons: [coupon],
      transactions: [],
    };
    const path = org + '/loyalty/accounts/cv';
    await page.route(path, (r) => r.fulfill({ json: account }));
    await page.route(path + '/adjustments', (r) => {
      account.balance += r.request().postDataJSON().points;
      return r.fulfill({ json: account });
    });
    const cancel = org + '/loyalty/coupons/one/cancel';
    await page.route(cancel, (r) => {
      coupon.status = 'cancelled';
      return r.fulfill({ json: coupon });
    });
    await page.goto(url());
    await page.getByRole('tab', { name: c.open, exact: true }).click();
    await button(page, c.card + ': ' + client.name).click();
    await button(page, t.navigation.more).click();
    await button(page, b.adjustOpen).click();
    const form = page.getByTestId('bonus-adjust');
    await form.getByLabel(b.adjustPoints).fill('-1,5');
    await form.getByLabel(b.adjustReason).fill('Test');
    await twice(button(page, b.adjust), path + '/adjustments');
    await expect(form).toHaveCount(0);
    expect(account.balance).toBe(3.5);
    const remove = button(page, fill(b.cancelOne, { code: coupon.code }));
    await remove.click();
    const write = await twice(button(page, b.cancelYes), cancel);
    expect(write.postDataJSON()).toEqual({ version: 1 });
    await expect(remove).toHaveCount(0);
  });
}

export function tillScenarios(locale: 'pl' | 'de', url: () => string) {
  const t = DICTIONARIES[locale];
  test('record cash withdrawal', async ({ page }) => {
    await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
    await installAuditSession(page, 'owner');
    const till = {
      date,
      currency: 'PLN',
      expectedCashGrosze: 2500,
      visitsCashGrosze: 2500,
      visitsProductsGrosze: 0,
      visitsVoucherGrosze: 0,
      vouchersCashGrosze: 0,
      cashInGrosze: 0,
      cashOutGrosze: 0,
      otherPayments: [],
      movements: [],
      close: null,
      unclosedDay: null,
    };
    await page.route(base + '/reports/till-close?*', (r) => r.fulfill({ json: till }));
    await page.route(base + '/reports?*', (r) =>
      r.fulfill({
        json: {
          from: date,
          to: date,
          location: { currency: 'PLN' },
          scope: 'location',
          totals: { completed: 1, paid: 1, revenueGrosze: 2500 },
          payments: [],
          tips: { totalGrosze: 0 },
        },
      }),
    );
    const path = base + '/reports/till-movements';
    await page.route(path, (r) =>
      r.fulfill({
        json: {
          ...till,
          expectedCashGrosze: 1250,
          cashOutGrosze: 1250,
          movements: [
            {
              ...r.request().postDataJSON(),
              id: 'move',
              createdByName: 'Anna',
              createdAt: date + 'T11:00:00Z',
            },
          ],
        },
      }),
    );
    await page.goto(url());
    await page.getByTestId('calendar-summary-action').click();
    const panel = page.getByTestId('till');
    await panel.getByRole('button', { name: t.navigation.more }).click();
    await button(page, t.day.tillMove).click();
    const form = panel.getByTestId('till-move-form');
    await form.getByLabel(fill(t.day.tillMoveAmount, { currency: 'zł' })).fill('12,50');
    await form.getByLabel(t.day.tillMoveNote).fill('Test');
    const write = await twice(form.getByRole('button', { name: t.day.tillSave }), path);
    expect(write.postDataJSON()).toEqual({
      date,
      amountGrosze: 1250,
      kind: 'out',
      note: 'Test',
    });
    const moves = panel.getByTestId('till-moves');
    await expect(moves).toContainText('Test');
    await page.route(path + '/move', (r) => r.fulfill({ json: till }));
    await twice(moves.getByRole('button', { name: /Test/ }), path + '/move', 'DELETE');
    await expect(moves).toHaveCount(0);
  });

  test('close the till', async ({ page }) => {
    await page.clock.setFixedTime(new Date(date + 'T11:40:00Z'));
    await installAuditSession(page, 'owner');
    const till = { date, controlled: true, expectedCashGrosze: 1250, close: null };
    await page.route(base + '/reports/settlement?*', (r) =>
      r.fulfill({
        json: {
          date,
          scope: 'location',
          controlled: true,
          servicesGrosze: 1250,
          productsGrosze: 0,
          staff: [],
        },
      }),
    );
    const path = base + '/reports/till-close';
    await page.route(path + '?*', (r) => r.fulfill({ json: till }));
    await page.route(path, (r) =>
      r.fulfill({ json: { ...till, close: { closedByName: 'Anna' } } }),
    );
    await page.goto(url());
    await page.getByTestId('calendar-summary-action').click();
    await button(page, t.day.tillClose).click();
    await page.getByLabel(t.accounting.counted, { exact: true }).fill('12,50');
    await page.getByLabel(t.accounting.fiscal, { exact: true }).fill('12,50');
    const write = await twice(button(page, t.day.tillClose), path, 'PUT');
    expect(write.postDataJSON()).toMatchObject({ date, countedCashGrosze: 1250 });
  });
}
