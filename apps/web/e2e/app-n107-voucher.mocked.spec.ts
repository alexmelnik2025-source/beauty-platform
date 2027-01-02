import { expect, test, type Page } from '@playwright/test';
import type { ClientVoucher, ClientVoucherOrder } from '../../mobile-client/src/api';
import { formatPrice } from '../../mobile-client/src/format';
import { DICTIONARIES as clientText, fill } from '../../mobile-client/src/i18n';
import { buyWords } from '../../mobile-client/src/screens/voucher/buyWords';
import { walletWords } from '../../mobile-client/src/screens/walletWords';
import { DICTIONARIES as businessText } from '../../mobile-business/src/i18n';
import { orderWords, voucherMoney } from '../../mobile-business/src/voucherOrders';
import {
  expectAuditTextFits,
  auditBase,
  installAuditSession,
  salon,
  useAuditPreview,
} from './audit-business';
import { mockBookingAccount } from './booking-account';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';
import { visitCheckout } from './visit-checkout';

const businessUrl = useAuditPreview();
let client: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  client = await serveApp('mobile-client');
});
test.afterAll(() => client?.server.close());

const date = '2027-01-05';
const now = date + 'T14:00:00Z';
const name = 'Anna Demo';
const code = 'JQXVKCDZ';
const base = '**' + auditBase;
const button = (page: Page, label: string) =>
  page.getByRole('button', { name: label, exact: true });

// Both apps see the same order. Only the salon payment issues a code to the client.
async function mockJourney(phone: Page, desk: Page, locale: 'pl' | 'de') {
  await phone.clock.setFixedTime(new Date(now));
  await desk.clock.setFixedTime(new Date(now));
  await phone.route('**/v1/**', (r) => r.fulfill({ json: { items: [] } }));
  await mockBookingAccount(phone, locale);
  await phone.route('**/v1/client/me/contact', (r) =>
    r.fulfill({ json: { email: 'anna@example.com', name, phone: null } }),
  );
  await installAuditSession(desk, 'owner');
  const orders: ClientVoucherOrder[] = [];
  const items: ClientVoucher[] = [];
  const writes: string[] = [];
  await phone.route('**/v1/client/gift-voucher-salons', (r) =>
    r.fulfill({
      json: {
        items: [
          {
            name: salon.name,
            slug: salon.slug,
            city: salon.city,
            currency: 'PLN',
            rating: null,
            visited: true,
            offer: {
              presetsGrosze: [10000, 20000, 30000, 40000],
              minGrosze: 5000,
              maxGrosze: 100000,
              validMonths: 12,
            },
          },
        ],
      },
    }),
  );
  await phone.route('**/v1/client/gift-vouchers', (r) => r.fulfill({ json: { orders, items } }));
  await phone.route('**/v1/client/gift-voucher-orders', (r) => {
    const body = r.request().postDataJSON();
    expect(body).toEqual({ slug: salon.slug, amountGrosze: 20_000, gift: null });
    expect(r.request().headers()['idempotency-key']).toBeTruthy();
    writes.push('order');
    const order: ClientVoucherOrder = {
      id: 'order',
      number: 4821,
      salonName: salon.name,
      amountGrosze: body.amountGrosze,
      currency: 'PLN',
      status: 'waiting',
      gift: null,
      createdDate: date,
      expiresDate: '2027-01-19',
    };
    orders.push(order);
    return r.fulfill({ status: 201, json: order });
  });
  const forDesk = ({ id, number, amountGrosze, status }: ClientVoucherOrder) => ({
    id,
    number,
    amountGrosze,
    status,
    clientName: name,
    gift: false,
    date,
    time: '15:00',
  });
  await desk.route(base + '/gift-vouchers', (r) =>
    r.fulfill({
      json: {
        vouchers: [],
        activeBalanceGrosze: 0,
        expiringSoon: { until: '2027-02-04', count: 0, balanceGrosze: 0 },
      },
    }),
  );
  await desk.route(base + '/gift-voucher-orders', (r) =>
    r.fulfill({ json: { currency: 'PLN', orders: orders.map(forDesk) } }),
  );
  await desk.route(base + '/gift-voucher-orders/order/pay', (r) => {
    expect(r.request().postDataJSON()).toEqual({ paymentMethod: 'card' });
    expect(r.request().headers()['idempotency-key']).toBeTruthy();
    writes.push('confirm');
    const order = orders.shift()!;
    items.push({
      id: 'voucher',
      orderId: order.id,
      code,
      salonName: order.salonName,
      amountGrosze: order.amountGrosze,
      balanceGrosze: order.amountGrosze,
      currency: 'PLN',
      status: 'active',
      soldDate: date,
      validUntil: '2028-01-05',
      gift: null,
      canGive: false,
      uses: [],
    });
    return r.fulfill({ json: { ...forDesk(order), status: 'paid' } });
  });

  const visit = {
    id: 'visit',
    version: 1,
    date,
    time: '14:00',
    start: date + 'T13:00:00Z',
    end: date + 'T13:30:00Z',
    status: 'completed',
    source: 'manual',
    service: { id: 'cut', name: 'Bob' },
    staff: { id: 'staff', displayName: 'Ola' },
    customer: { id: 'anna', name, phone: null, email: null },
    durationMinutes: 30,
    priceGrosze: 12_000,
    discountGrosze: 0,
    tipGrosze: 0,
    paidAt: null,
    history: [],
  };
  const path = base + '/appointments/visit';
  await desk.route(base + '/calendar?*', (r) =>
    r.fulfill({ json: { from: date, location: salon, staff: [], appointments: [visit] } }),
  );
  await desk.route(path, (r) => r.fulfill({ json: visit }));
  await desk.route(path + '/products', (r) =>
    r.fulfill({ json: { sales: [], reservations: [], totalGrosze: 0 } }),
  );
  await desk.route(path + '/gift-voucher-payments', (r) =>
    r.fulfill({ json: { payments: [], totalGrosze: 0 } }),
  );
  await desk.route(path + '/gift-voucher-balance/' + code, (r) => {
    const { balanceGrosze, status, validUntil } = items[0]!;
    return r.fulfill({ json: { balanceGrosze, status, validUntil } });
  });
  await desk.route(path + '/payment', (r) => {
    const body = r.request().postDataJSON();
    expect(body).toMatchObject({
      paid: true,
      version: 1,
      checkout: {
        method: 'voucher',
        voucherCode: code,
        voucherGrosze: 12_000,
        totalGrosze: 12_000,
        tipGrosze: 0,
      },
    });
    expect(body.checkout.restMethod).toBeUndefined();
    writes.push('visit');
    const voucher = items[0]!;
    voucher.balanceGrosze -= body.checkout.voucherGrosze;
    voucher.uses.push({
      id: 'use',
      date,
      amountGrosze: body.checkout.voucherGrosze,
      serviceName: visit.service.name,
    });
    Object.assign(visit, {
      version: 2,
      paidAt: now,
      checkoutMethod: 'voucher',
      voucherGrosze: 12_000,
    });
    return r.fulfill({ json: visit });
  });
  return writes;
}

async function wallet(page: Page, locale: 'pl' | 'de') {
  await page.goto(client.url);
  await openClientTab(page, 'profile');
  await page.getByRole('tab', { name: clientText[locale].bonuses.tab, exact: true }).click();
  await page.getByRole('tab', { name: walletWords[locale].vouchers, exact: true }).click();
}

for (const locale of ['pl', 'de'] as const)
  for (const width of [320, 390])
    for (const colorScheme of ['light', 'dark'] as const)
      test.describe(`${locale} ${width} ${colorScheme}`, () => {
        test.use({
          locale: locale === 'de' ? 'de-DE' : 'pl-PL',
          viewport: { width, height: 844 },
          isMobile: true,
          colorScheme,
        });
        test('order in the client app, pay at the salon and settle a visit with the issued code', async ({
          page: phone,
          context,
        }) => {
          const desk = await context.newPage();
          const writes = await mockJourney(phone, desk, locale);
          const w = buyWords[locale];
          await wallet(phone, locale);
          await button(phone, w.buy).click();
          await phone.getByRole('button', { name: /^Studio DR/ }).click();
          await button(phone, w.next).click();
          await expect(phone.getByText(w.inSalon, { exact: true })).toBeVisible();
          await button(
            phone,
            fill(w.order, { amount: formatPrice(20_000, 'PLN', locale) }),
          ).click();
          await expect(phone.getByRole('heading', { name: w.waiting, exact: true })).toBeVisible();
          await expect(phone.getByLabel('4 8 2 1')).toHaveText('4821');
          await expect(phone.locator('body')).not.toContainText(/JQXV\s*KCDZ/);

          const t = businessText[locale];
          const o = orderWords[locale];
          const amount = voucherMoney(20_000, 'PLN', locale);
          await desk.goto(businessUrl());
          await desk.getByRole('tab', { name: t.navigation.more, exact: true }).click();
          await button(desk, t.vouchers.open).click();
          await button(desk, `${o.take}: ${o.item}, ${name}, ${amount}`).click();
          await expect(desk.getByText(name + ' · № 4821')).toBeVisible();
          await desk.getByRole('radio', { name: t.visit.paymentMethods.card, exact: true }).click();
          await button(desk, fill(o.paid, { amount })).click();
          await expect(desk.getByRole('status')).toContainText(name);
          await expect(phone.getByRole('heading', { name: w.ready, exact: true })).toBeVisible();
          const issued = phone.getByText('JQXV KCDZ', { exact: true });
          await expectAuditTextFits(issued);

          await desk.goto(businessUrl());
          await desk.getByText(name, { exact: true }).first().click();
          const checkout = visitCheckout(desk, locale);
          await checkout.open.click();
          await checkout.method('voucher').click();
          await desk.getByLabel(t.checkout.code, { exact: true }).fill(await issued.innerText());
          await expect(desk.getByTestId('voucher-balance')).toContainText(/200.*120.*80/);
          await expectAuditTextFits(checkout.pay);
          await checkout.pay.click();
          await expect(checkout.pay).toHaveCount(0);
          await expect(
            desk.getByText('✓ ' + t.visit.paid + ' · ' + t.checkout.voucher.toLowerCase(), {
              exact: true,
            }),
          ).toBeVisible();
          expect(writes).toEqual(['order', 'confirm', 'visit']);
          await wallet(phone, locale);
          await expect(
            phone.getByText(formatPrice(8_000, 'PLN', locale), { exact: true }).first(),
          ).toBeVisible();
        });
      });
