import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { visitCheckout } from './visit-checkout';

const preview = useAuditPreview();
const date = '2026-12-08';
const path = '**' + auditBase;
async function openVisit(
  page: Page,
  role: 'owner' | 'staff',
  status: 'confirmed' | 'completed',
  own = true,
  now = '20:01',
) {
  await page.clock.install({ time: new Date(date + 'T' + now + ':00+01:00') });
  await installAuditSession(page, role, own ? {} : { viewAllAppointments: true });
  const staff = { id: own ? 'staff' : 'other', displayName: own ? 'Anna' : 'Jan' };
  const visit = {
    id: 'pa',
    version: 1,
    date,
    time: '08:00',
    start: date + 'T07:00:00Z',
    end: date + 'T07:30:00Z',
    durationMinutes: 30,
    status,
    staff,
    service: { id: 'cut', name: 'Strzyżenie' },
    customer: { id: 'ewa', name: 'Ewa' },
    priceGrosze: 2500,
    tipGrosze: 0,
    paidAt: null as string | null,
    paymentMethod: null as string | null,
  };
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
  const detail = path + '/appointments/pa';
  await page.route(detail, (r) => r.fulfill({ json: visit }));
  await page.route(detail + '/gift-voucher-payments', (r) =>
    r.fulfill({ json: { payments: [], totalGrosze: 0 } }),
  );
  await page.route(detail + '/payment', (r) => {
    expect(r.request().postDataJSON()).toEqual({ paid: true, version: 1, method: 'transfer' });
    visit.paidAt = visit.end;
    visit.paymentMethod = 'transfer';
    visit.version++;
    return r.fulfill({ json: visit });
  });
  await page.goto(preview());
  await page.getByRole('button', { name: /Ewa · Strzyżenie( · .+)?$/ }).press('Enter');
  await expect(page.getByText(pl.visit.status[status], { exact: true })).toBeVisible();
}

for (const width of [320, 390]) {
  test.describe('Visit permissions at ' + width + 'px', () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });
    test('staff loses the cancel action when the open visit reaches twelve hours', async ({
      page,
    }) => {
      await openVisit(page, 'staff', 'confirmed', true, '19:59');
      const cancel = page.getByRole('button', { name: pl.visit.cancel, exact: true });
      await cancel.click();
      await expect(page.getByLabel(pl.visit.reason, { exact: true })).toBeVisible();
      await page.clock.fastForward(60000);
      await expect(page.getByText(pl.visit.cancelTooLate)).toBeVisible();
      await expect(cancel).toHaveCount(0);
    });
    test('shows the server deadline error beside the cancellation reason', async ({ page }) => {
      await openVisit(page, 'staff', 'confirmed', true, '19:50');
      await page.route(path + '/appointments/pa/cancel', (r) =>
        r.fulfill({
          status: 403,
          json: { error: { code: 'CANCEL_TOO_LATE', message: 'Server deadline reached' } },
        }),
      );
      const cancel = page.getByRole('button', { name: pl.visit.cancel, exact: true });
      await cancel.click();
      const reason = page.getByLabel(pl.visit.reason, { exact: true });
      await reason.fill('Zmiana planów');
      await cancel.click();
      await page.getByRole('button', { name: pl.visit.cancelYes, exact: true }).click();
      await expect(reason).toHaveAccessibleDescription(pl.visit.cancelTooLate);
    });
    test('owner can cancel a visit older than twelve hours', async ({ page }) => {
      await openVisit(page, 'owner', 'confirmed');
      await page.getByRole('button', { name: pl.visit.cancel, exact: true }).click();
      await expect(page.getByLabel(pl.visit.reason, { exact: true })).toBeVisible();
    });
    test('staff can take payment for their own completed visit', async ({ page }) => {
      await openVisit(page, 'staff', 'completed');
      await expect(page.getByText(/^25\s*zł$/)).toBeVisible();
      await visitCheckout(page).openVoucher();
      const voucher = {
        id: 'gift',
        code: 'ABCD1234',
        status: 'active',
        amountGrosze: 2500,
        balanceGrosze: 2500,
      };
      await page.route(path + '/gift-vouchers/code/ABCD1234', (r) =>
        r.fulfill({ json: { voucher, uses: [] } }),
      );
      await page.route(path + '/gift-vouchers/gift/redeem', (r) => {
        expect(r.request().postDataJSON()).toMatchObject({
          appointmentId: 'pa',
          amountGrosze: 2500,
        });
        return r.fulfill({ json: { voucher: { ...voucher, balanceGrosze: 0 } } });
      });
      const vouchers = page.getByTestId('visit-vouchers');
      await vouchers.getByLabel(pl.vouchers.code, { exact: true }).fill(voucher.code);
      await vouchers.getByRole('button', { name: pl.vouchers.pay, exact: true }).click();
      await expect(vouchers.getByRole('status')).toContainText(/25,00/);
      await visitCheckout(page).method('transfer').click();
      await visitCheckout(page).pay.click();
      await expect(page.getByText('✓ Opłacono · przelew', { exact: true })).toBeVisible();
    });
    test('a read-only visit has no payment actions', async ({ page }) => {
      await openVisit(page, 'staff', 'completed', false);
      await expect(page.getByText(pl.visit.status.completed, { exact: true })).toBeVisible();
      await expect(visitCheckout(page).open).toHaveCount(0);
    });
  });
}
