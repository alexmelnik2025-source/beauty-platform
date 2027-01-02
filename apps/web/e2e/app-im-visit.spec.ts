import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import type { AppointmentDetail, VisitCoupons } from '../../mobile-business/src/api';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { serveApp } from './mobile-app';
import { visitCheckout } from './visit-checkout';

const date = '2026-12-03';
const path = auditBase + '/appointments/im';
const v = pl.visit;
const gift = pl.vouchers;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const visitRow = (page: Page) => page.getByRole('button', { name: /Ewa · Strzyżenie( · .+)?$/ });

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

async function openVisit(
  page: Page,
  status: AppointmentDetail['status'],
  {
    future = false,
    paid = false,
    coupons = { tier: null, applied: [], available: [] },
  }: { future?: boolean; paid?: boolean; coupons?: VisitCoupons } = {},
) {
  await page.clock.setFixedTime(new Date(date + (future ? 'T08:00:00Z' : 'T14:00:00Z')));
  await installAuditSession(page, 'owner');
  const visit = {
    id: 'im',
    version: 1,
    date,
    time: '12:00',
    start: date + 'T11:00:00Z',
    end: date + 'T11:30:00Z',
    status,
    service: { id: 'cut', name: 'Strzyżenie' },
    staff: { id: 'staff', displayName: 'Anna' },
    customer: { id: 'ewa', name: 'Ewa' },
    durationMinutes: 30,
    paidAt: paid ? date + 'T11:30:00Z' : null,
    paymentMethod: paid ? 'cash' : null,
    priceGrosze: 1001,
    tipGrosze: 0,
    discountGrosze: 0,
  };
  const location = { id: 'loc', name: 'Studio IM', timezone: 'Europe/Warsaw', currency: 'PLN' };
  const reads: Record<string, unknown> = {
    [auditBase + '/calendar']: { from: date, location, staff: [], appointments: [visit] },
    [auditBase + '/waitlist']: { items: [] },
    [auditBase + '/products']: { products: [], sold30Days: [] },
    [path]: visit,
    [path + '/photos']: { items: [] },
    [path + '/coupons']: coupons,
    [path + '/gift-voucher-payments']: { totalGrosze: 0, payments: [] },
    [path + '/products']: { sales: [], totalGrosze: 0 },
    [path + '/reservations']: { reservations: [], toHandGrosze: 0 },
  };
  await page.route('**' + auditBase + '/**', (route) => {
    const key = new URL(route.request().url()).pathname;
    return route.request().method() === 'GET' && key in reads
      ? route.fulfill({ json: reads[key] })
      : route.fallback();
  });
  await page.goto(app.url);
  await visitRow(page).press('Enter');
  await scaleAuditText(page, page.getByRole('heading', { name: '12:00–12:30' }));
  return visit;
}

async function doubleTap(control: Locator) {
  await expect(control).toBeEnabled();
  await control.evaluate((element: HTMLElement) => {
    element.click();
    element.click();
  });
}

async function expectTarget(control: Locator) {
  const box = (await control.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
}

for (const status of ['completed', 'no_show'] as const) {
  test(`reopening during a double tap reads the saved ${status} status`, async ({ page }) => {
    const visit = await openVisit(page, 'confirmed');
    const sent: Route[] = [];
    await page.route('**' + path + '/status', (r) => {
      sent.push(r);
    });
    const control = button(page, status === 'completed' ? v.markCame : v.markNoShow);
    await expectTarget(control);
    await doubleTap(control);
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]!.request().postDataJSON()).toEqual({ version: 1, status });
    await button(page, v.back).click();
    await visitRow(page).press('Enter');
    await expect(page.getByText(pl.loading, { exact: true })).toBeVisible();
    await expect(control).toHaveCount(0);
    Object.assign(visit, { status, version: 2 });
    await sent[0]!.fulfill({ json: visit });
    await expect(page.getByText(v.status[status], { exact: true })).toBeVisible();
    await expect(control).toHaveCount(0);
    expect(sent).toHaveLength(1);
  });
}

test('cancellation keeps the reason offline and closes when another user has cancelled', async ({
  page,
}) => {
  const visit = await openVisit(page, 'confirmed', { future: true });
  const sent: Route[] = [];
  await page.route('**' + path + '/cancel', (r) => {
    sent.push(r);
  });
  await button(page, v.cancel).click();
  const reason = page.getByRole('textbox', { name: v.reason });
  await button(page, v.cancel).click();
  await expect(reason).toHaveAccessibleDescription('! ' + v.badReason);
  await reason.fill('Na prośbę klientki');
  await button(page, v.cancel).click();
  const yes = button(page, v.cancelYes);
  await expectTarget(yes);
  await doubleTap(yes);
  await expect(yes).toBeDisabled();
  await expect.poll(() => sent.length).toBe(1);
  await sent[0]!.abort('connectionreset');
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(reason).not.toHaveAccessibleDescription(/Brak połączenia/);
  await expect(reason).toHaveValue('Na prośbę klientki');
  await doubleTap(yes);
  await expect.poll(() => sent.length).toBe(2);
  for (const r of sent)
    expect(r.request().postDataJSON()).toEqual({ version: 1, reason: 'Na prośbę klientki' });
  Object.assign(visit, { status: 'cancelled', version: 2 });
  await sent[1]!.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
  await expect(page.getByText(v.status.cancelled, { exact: true })).toBeVisible();
  await expect(page.getByText(v.conflict)).toBeVisible();
  await expect(yes).toHaveCount(0);
  await expect(reason).toHaveCount(0);
});

test('a failed tip can be reopened and saved in exact grosze', async ({ page }) => {
  const visit = await openVisit(page, 'completed', { paid: true });
  await button(page, v.edit).click();
  const field = page.getByRole('textbox', { name: fill(v.tip, { currency: 'zł' }) });
  const save = button(page, v.tipSave);
  await expect(page.getByText(pl.clients.coupons + ' (0)', { exact: true })).toHaveCount(0);
  await field.fill('1 2,50');
  await expect(field).toHaveAccessibleDescription('! ' + v.tipInvalid);
  await expect(save).toBeDisabled();
  await field.fill('1\u202f000,01');
  const sent: Route[] = [];
  await page.route('**' + path + '/tip', (r) => {
    sent.push(r);
  });
  await doubleTap(save);
  await expect.poll(() => sent.length).toBe(1);
  await sent[0]!.abort('connectionreset');
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(field).not.toHaveAccessibleDescription(/Brak połączenia/);
  await button(page, v.back).click();
  await visitRow(page).press('Enter');
  await button(page, v.edit).click();
  await expect(field).toHaveValue('1\u202f000,01');
  await doubleTap(save);
  await expect.poll(() => sent.length).toBe(2);
  for (const r of sent)
    expect(r.request().postDataJSON()).toEqual({ version: 1, tipGrosze: 100001 });
  Object.assign(visit, { tipGrosze: 100001, version: 2 });
  await sent[1]!.fulfill({ json: visit });
  await expect(field).toHaveValue('1000,01');
  await expect(save).toBeDisabled();
});

test('an unusable gift voucher stays at its field and a corrected payment is sent once', async ({
  page,
}) => {
  await openVisit(page, 'completed');
  await visitCheckout(page).openVoucher();
  await expect(page.getByText(gift.noUses, { exact: true })).toBeVisible();
  const code = page.getByRole('textbox', { name: gift.code, exact: true });
  const amount = page.getByRole('textbox', { name: gift.payAmount });
  const pay = button(page, gift.pay);
  await expectTarget(code);
  await expectTarget(pay);
  await expect(amount).toHaveValue('10,01');
  await amount.fill('0,01');
  const writes: Route[] = [];
  await page.route('**' + auditBase + '/gift-vouchers/*/redeem', (r) => {
    writes.push(r);
  });
  for (const [status, message] of [
    ['expired', gift.errorExpired],
    ['cancelled', gift.errorCancelled],
    ['used', gift.statusUsed],
  ] as const) {
    await page.route(
      '**' + auditBase + '/gift-vouchers/code/ABCD1234',
      (r) => r.fulfill({ json: { voucher: { id: 'gift', status }, uses: [] } }),
      { times: 1 },
    );
    await code.fill('abcd‑1234');
    await doubleTap(pay);
    await expect(code).toHaveAccessibleDescription('! ' + message);
    await expect(code).toBeFocused();
    await expectAuditTextFits(page.getByTestId('visit-vouchers').getByRole('alert'));
    expect(writes).toHaveLength(0);
  }
  await page.route('**' + auditBase + '/gift-vouchers/code/NEW12345', (r) =>
    r.fulfill({
      json: { voucher: { id: 'good', status: 'active', balanceGrosze: 100 }, uses: [] },
    }),
  );
  await code.fill('new1-2345');
  await doubleTap(pay);
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]!.request().postDataJSON()).toEqual({
    appointmentId: 'im',
    note: 'Strzyżenie',
    amountGrosze: 1,
  });
  await page.route('**' + path + '/gift-voucher-payments', (r) =>
    r.fulfill({
      json: {
        totalGrosze: 1,
        payments: [
          { id: 'p', voucherId: 'good', code: 'NEW12345', time: '12:30', amountGrosze: 1 },
        ],
      },
    }),
  );
  await writes[0]!.fulfill({ json: { voucher: { balanceGrosze: 0 } } });
  await expect(page.getByTestId('visit-voucher-left')).toContainText('10,00');
});

test('applying a listed coupon clears the matching unformatted draft after a retry', async ({
  page,
}) => {
  const c = v.coupons;
  const offer: VisitCoupons['available'][number] = {
    id: 'offer',
    code: 'AB12-CD34',
    name: 'Rabat',
    kind: 'discount_percent',
    version: 1,
    discountPercent: 10,
    discountGrosze: 100,
    expiresAt: null,
    problem: null,
  };
  const coupons: VisitCoupons = { tier: null, applied: [], available: [offer] };
  const visit = await openVisit(page, 'completed', { coupons });
  const field = page.getByRole('textbox', { name: c.code, exact: true });
  await field.fill('ab12 cd34');
  const sent: Route[] = [];
  await page.route('**' + path + '/coupons', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: coupons });
    sent.push(r);
  });
  await doubleTap(button(page, c.useCode));
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.request().postDataJSON()).toEqual({ version: 1, code: offer.code });
  await sent[0]!.abort('connectionreset');
  await expect(field).toHaveValue('ab12 cd34');
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(field).not.toHaveAccessibleDescription(/Brak połączenia/);
  const useOffer = button(page, fill(c.useOne, { code: offer.code }));
  await expectTarget(useOffer);
  await doubleTap(useOffer);
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]!.request().postDataJSON()).toEqual({ version: 1, couponId: offer.id });
  coupons.available = [];
  coupons.applied = [offer];
  Object.assign(visit, { version: 2, discountGrosze: 100 });
  await sent[1]!.fulfill({ json: visit });
  await expect(button(page, fill(c.removeOne, { code: offer.code }))).toBeVisible();
  await expect(field).toHaveValue('');
  await expect(page.getByText(/Do zapłaty: 9,01/)).toBeVisible();
});
