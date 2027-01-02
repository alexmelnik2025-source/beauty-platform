import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';
import { visitCheckout } from './visit-checkout';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 844 }, isMobile: true });

test('retry reads the visit ledger after a damaged payment receipt', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const date = '2026-12-05';
  await page.clock.setFixedTime(new Date(date + 'T14:00:00Z'));
  const visit = {
    id: 'mt',
    version: 1,
    date,
    time: '12:00',
    start: date + 'T11:00:00Z',
    end: date + 'T11:30:00Z',
    status: 'completed',
    paidAt: null,
    staff: { id: 'staff', displayName: 'Anna' },
    customer: { id: 'ewa', name: 'Ewa' },
    service: { id: 'cut', name: 'MT' },
    durationMinutes: 30,
    priceGrosze: 2500,
    discountGrosze: 0,
    tipGrosze: 0,
  };
  const path = '**' + auditBase;
  await page.route(path + '/calendar?**', (r) =>
    r.fulfill({
      json: {
        from: date,
        location: { id: 'loc', timezone: 'Europe/Warsaw', currency: 'PLN' },
        staff: [],
        appointments: [visit],
      },
    }),
  );
  await page.route(path + '/appointments/mt', (r) => r.fulfill({ json: visit }));
  const voucher = {
    id: 'gift',
    code: 'ABCD1234',
    status: 'active',
    amountGrosze: 2000,
    balanceGrosze: 1500,
  };
  await page.route(path + '/gift-vouchers/code/ABCD1234', (r) =>
    r.fulfill({ json: { voucher, uses: [] } }),
  );
  let writes = 0;
  let ledgerReads = 0;
  await page.route(path + '/gift-vouchers/gift/redeem', (r) => {
    expect(r.request().postDataJSON()).toMatchObject({ amountGrosze: 1001, appointmentId: 'mt' });
    writes++;
    return r.fulfill({ status: 200, contentType: 'application/json', body: '{' });
  });
  await page.route(path + '/appointments/mt/gift-voucher-payments', (r) => {
    if (++ledgerReads === 2) return r.abort('connectionreset');
    const payment = {
      id: 'use',
      voucherId: 'gift',
      amountGrosze: 1001,
      code: voucher.code,
      time: '12:31',
    };
    return r.fulfill({
      json: { payments: writes ? [payment] : [], totalGrosze: writes ? 1001 : 0 },
    });
  });
  await page.goto(app.url);
  await page.getByRole('button', { name: /Ewa · MT( · .+)?$/ }).press('Enter');
  const section = page.getByTestId('visit-vouchers');
  const button = (name: string) => section.getByRole('button', { name, exact: true });
  const v = pl.vouchers;
  await visitCheckout(page).openVoucher();
  await section.getByLabel(v.code, { exact: true }).fill(' abcd 1234 ');
  await button(v.pay).click();
  const amount = section.getByTestId('visit-voucher-amount');
  await expect(section.getByRole('alert')).toContainText(v.errorBalance);
  await expect(amount).toHaveAccessibleDescription(/15,00/);
  expect(writes).toBe(0);
  await amount.fill('10,01');
  await button(v.pay).dblclick();
  await button(pl.day.refresh + ': ' + v.title).click();
  await expect(section.getByTestId('visit-voucher-left')).toContainText('14,99');
  await expect(visitCheckout(page).voucher).toBeVisible();
  expect({ writes, ledgerReads }).toEqual({ writes: 1, ledgerReads: 3 });
});
