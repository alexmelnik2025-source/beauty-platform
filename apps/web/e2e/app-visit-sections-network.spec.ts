import { saleSheet } from './sale-sheet';
import { stepCalendarDay } from './calendar-day-navigation';
import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
  type Route,
} from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';
import { visitCheckout } from './visit-checkout';
import { openStock } from './shop-screens';

const customer = 'Katarzyna Kowalska';
const service = 'Strzyżenie';
const product = 'Odżywka';
const barcode = '5901234567893';
async function createVisit(request: APIRequestContext) {
  const account = { email: `ce-${crypto.randomUUID()}@example.com`, password: crypto.randomUUID() };
  const address = freshAddress();
  await expect(
    await request.post('/v1/auth/register', {
      headers: address,
      data: { ...account, name: 'Anna' },
    }),
  ).toBeOK();
  const mail = await waitForEmail(account.email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await expect(
    await request.post('/v1/auth/verify-email', {
      headers: address,
      data: { token: decodeURIComponent(token) },
    }),
  ).toBeOK();
  const login = await request.post('/v1/auth/login', {
    headers: address,
    data: { ...account, clientType: 'mobile' },
  });
  await expect(login).toBeOK();
  const { accessToken, refreshToken } = await login.json();
  async function create(path: string, data: object): Promise<string> {
    const response = await request.post(path, {
      headers: { ...address, Authorization: `Bearer ${accessToken}` },
      data,
    });
    await expect(response).toBeOK();
    return (await response.json()).id;
  }
  const org = await create('/v1/organizations', { name: 'Salon CE' });
  const locations = `/v1/organizations/${org}/locations`;
  const location = await create(locations, {
    name: 'Salon CE',
    city: 'Warszawa',
    postalCode: '00-001',
    addressLine: 'Bema 1',
  });
  const base = `${locations}/${location}`;
  const serviceId = await create(`${base}/services`, {
    name: service,
    durationMinutes: 30,
    priceGrosze: 9000,
  });
  const staffId = await create(`${base}/staff`, { displayName: 'Anna', serviceIds: [serviceId] });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const start = new Date(Date.parse(today + 'T12:00:00Z') - 86_400_000).toISOString();
  const id = await create(`${base}/appointments`, {
    start,
    serviceId,
    staffId,
    alreadyHappened: true,
    allowOutsideHours: true,
    customer: { name: customer, phone: '+48600123456' },
  });
  await create(`${base}/products`, { name: product, priceGrosze: 2900, stockQuantity: 4, barcode });
  return { today, base, path: `${base}/appointments/${id}`, refreshToken };
}

// Hold the write until the pending UI is visible. Abort before it reaches the API,
// then remove only this handler so a deliberate retry can go through normally.
async function interruptWrite(
  page: Page,
  path: string,
  control: Locator,
  pendingControl = control,
  retryControl = control,
) {
  const pattern = `**${path}`;
  const writes: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const handler = async (route: Route) => {
    if (route.request().method() === 'GET') return route.fallback();
    writes.push(route.request().method());
    await gate;
    await route.abort('connectionreset');
  };
  await page.route(pattern, handler);
  try {
    await expect(control).toBeEnabled();
    await control.evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
    await expect.poll(() => writes.length).toBe(1);
    await expect(pendingControl).toBeDisabled();
    release();
    await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
      pl.offline.title,
    );
    await expect(retryControl).toBeEnabled();
    expect(writes).toHaveLength(1);
  } finally {
    release();
    await page.unroute(pattern, handler);
  }
}

test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  viewport: { width: 320, height: 844 },
  isMobile: true,
  locale: 'pl-PL',
});

test('visit actions keep drafts and send one write on a slow or broken connection', async ({
  page,
  request,
}) => {
  const { today, base, path, refreshToken } = await createVisit(request);
  const button = (scope: Page | Locator, name: string) =>
    scope.getByRole('button', { name, exact: true });
  const w = pl.waitlist;
  const c = pl.visit.coupons;
  const v = pl.vouchers;
  const p = pl.products;
  const entry = {
    id: 'ce',
    name: customer,
    date: today,
    status: 'waiting',
    createdAt: today + 'T08:00:00Z',
    serviceName: service,
    email: 'ce@example.com',
  };
  await page.route(`**${base}/waitlist?*`, (route) => route.fulfill({ json: { items: [entry] } }));
  const coupon = { id: 'ce', code: 'TEST24', name: 'Rabat', discountGrosze: 500, problem: null };
  await page.route(`**${path}/coupons`, (route) =>
    route.fulfill({ json: { tier: null, applied: [coupon], available: [] } }),
  );
  await page.route(`**${path}/reservations`, (route) =>
    route.fulfill({
      json: {
        reservations: [
          { id: 'ce', name: product, quantity: 1, totalGrosze: 2900, status: 'reserved' },
        ],
        toHandGrosze: 2900,
      },
    }),
  );
  await page.route(`**${base}/gift-vouchers/code/ABCD1234`, (route) =>
    route.fulfill({ json: { voucher: { id: 'ce' } } }),
  );
  const app = await serveApp('mobile-business');
  try {
    await page.addInitScript(
      (token) => localStorage.setItem('beauty.business.refreshToken', token),
      refreshToken,
    );
    await page.goto(app.url);
    await test.step('waitlist removal keeps the confirmation ready for retry', async () => {
      await page.getByTestId('calendar-summary-action').click();
      // The report renders above the waitlist and can move the tile mid-click.
      await expect(page.getByTestId('day-top')).toBeVisible();
      const waiting = button(page, `1 · ${pl.day.waiting}`);
      await waiting.click();
      await expect(waiting).toHaveAttribute('aria-expanded', 'true');
      const list = page.getByLabel(w.title, { exact: true });
      await button(list, `${w.remove}: ${customer}`).click();
      await interruptWrite(page, `${base}/waitlist/ce/remove`, button(list, w.removeYes));
      await button(list, w.removeNo).click();
    });

    await page.getByTestId('day-summary-back').click();
    await stepCalendarDay(page, -1);
    await page.getByRole('button', { name: `${customer} · ${service}` }).press('Enter');
    await expect(button(page, pl.visit.back)).toBeVisible();
    await test.step('coupon actions and voucher redemption keep the entered code and amount', async () => {
      const coupons = page.getByRole('heading', { name: c.title }).locator('..');
      await interruptWrite(
        page,
        `${path}/coupons/ce/remove`,
        button(coupons, fill(c.removeOne, { code: coupon.code })),
      );
      const code = coupons.getByRole('textbox', { name: c.code, exact: true });
      await code.fill('PROMO24');
      await interruptWrite(page, `${path}/coupons`, button(coupons, c.useCode));
      await expect(code).toHaveValue('PROMO24');
      await expect(code).not.toHaveAccessibleDescription(/Brak połączenia/);

      const vouchers = page.getByTestId('visit-vouchers');
      const checkout = visitCheckout(page);
      await checkout.openVoucher();
      const voucherCode = vouchers.getByLabel(v.code, { exact: true });
      const amount = vouchers.getByLabel(v.payAmount, { exact: true });
      await voucherCode.fill('ABCD-1234');
      await amount.fill('12,50');
      await interruptWrite(page, `${base}/gift-vouchers/ce/redeem`, button(vouchers, v.pay));
      await expect(voucherCode).toHaveValue('ABCD-1234');
      await expect(amount).toHaveValue('12,50');
      await expect(amount).not.toHaveAccessibleDescription(/Brak połączenia/);
      await checkout.close.click();
    });

    await test.step('reserved product and barcode sale can be retried', async () => {
      const hand = page.getByTestId('visit-to-hand');
      const give = button(hand, fill(p.toHandGiveFor, { name: product }));
      await give.click();
      const confirm = button(page, pl.businessMenu.orders.confirmHand);
      await interruptWrite(page, `${path}/reservations/ce/hand-over`, confirm, confirm, give);
      const sales = page.getByTestId('visit-products');
      const picker = saleSheet(page);
      await visitCheckout(page).openProducts();
      await picker.open.click();
      await picker.search.fill(barcode);
      await interruptWrite(page, `${path}/products`, picker.product(product));
      await expect(picker.search).toHaveValue(barcode);
      await picker.search.press('Enter');
      await expect(picker.search).toHaveValue('');
      await picker.close.click();
      await expect(button(sales, fill(p.removeSaleFor, { name: product }))).toBeVisible();
    });

    await test.step('payment method survives interrupted payment and method change', async () => {
      const { method, pay: paid } = visitCheckout(page);
      const transfer = method('transfer');
      await transfer.click();
      await page.route(`**${path}/payment`, (route) => route.abort('connectionreset'), {
        times: 1,
      });
      await paid.click();
      const paymentError = page
        .getByTestId('offline-banner')
        .getByRole('alert')
        .filter({ hasText: pl.offline.title });
      await expect(paymentError).toBeVisible();
      await expect(transfer).toHaveAttribute('aria-pressed', 'true');
      await paid.click();
      await button(page, pl.visit.edit).click();
      await expect(button(page, pl.visit.unmarkPaid)).toBeVisible();
      const cash = page.getByRole('radio', { name: pl.visit.paymentMethods.cash });
      await interruptWrite(page, `${path}/payment`, cash);
      await expect(cash).toBeChecked();
      const save = button(page, pl.day.tillSave);
      await expect(page.getByText(pl.navigation.unsaved, { exact: true })).toBeVisible();
      await interruptWrite(page, `${path}/payment`, save, cash);
      // Taps closer than a double tap count as one; a person retries after reading the error.
      await page.waitForTimeout(400);
      await save.click();
      await expect(page.getByText('✓ Opłacono · gotówka', { exact: true })).toBeVisible();
    });

    await test.step('delivery preserves quantity and accepts one explicit retry', async () => {
      await button(page, pl.visit.back).click();
      await page.getByRole('tab', { name: 'Sklep', exact: true }).click();
      await openStock(page);
      await button(page, p.deliveryTitle).click();
      const delivery = page.getByTestId('delivery');
      const quantity = delivery.getByLabel(fill(p.deliveryCame, { name: product }));
      await quantity.fill('3');
      const save = button(delivery, fill(p.deliverySave, { n: '3' }));
      await interruptWrite(page, `${base}/products/delivery`, save);
      await expect(quantity).toHaveValue('3');
      await expect(quantity).not.toHaveAccessibleDescription(/Brak połączenia/);
      await save.click();
      await expect(page.getByTestId('delivery-done')).toBeVisible();
    });
  } finally {
    app.server.close();
  }
});
