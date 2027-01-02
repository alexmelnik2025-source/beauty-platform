import { expect, test } from '@playwright/test';
import type { ClientVoucher, ClientVoucherOrder } from '../../mobile-client/src/api';
import { pl } from '../../mobile-client/src/locales/pl';
import { buyWords } from '../../mobile-client/src/screens/voucher/buyWords';
import { walletWords } from '../../mobile-client/src/screens/walletWords';
import { expectAuditTextFits } from './audit-business';
import { mockBookingAccount } from './booking-account';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 844 }, isMobile: true });

test('a lost order reply, payment during cancellation and two visits on the same voucher', async ({
  page,
}) => {
  const w = buyWords.pl;
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
  const order: ClientVoucherOrder = {
    id: 'order-369',
    salonName: 'Studio Ola',
    number: 7316,
    amountGrosze: 20_000,
    currency: 'PLN',
    gift: null,
    status: 'waiting',
    createdDate: '2027-01-02',
    expiresDate: '2027-01-16',
  };
  const voucher: ClientVoucher = {
    id: 'card-369',
    salonName: order.salonName,
    code: 'JQXVKCDZ',
    amountGrosze: order.amountGrosze,
    balanceGrosze: order.amountGrosze,
    currency: order.currency,
    validUntil: '2028-01-02',
    status: 'active',
    soldDate: order.createdDate,
    orderId: order.id,
    gift: null,
    canGive: false,
    uses: [],
  };
  await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [] } }));
  await mockBookingAccount(page);
  await page.route('**/v1/client/me/contact', (r) =>
    r.fulfill({ json: { name: 'Anna Nowak', email: 'anna@example.com', phone: null } }),
  );
  await page.route('**/v1/client/gift-voucher-salons', (r) =>
    r.fulfill({
      json: {
        items: [
          {
            name: order.salonName,
            slug: 'ola',
            city: 'Warszawa',
            currency: 'PLN',
            visited: true,
            rating: 4.9,
            offer: {
              presetsGrosze: [10_000, 20_000, 30_000],
              minGrosze: 5_000,
              maxGrosze: 200_000,
              validMonths: 12,
            },
          },
        ],
      },
    }),
  );
  const attempts: { key: string | undefined; body: unknown }[] = [];
  let paid = false;
  await page.route('**/v1/client/gift-vouchers', (r) =>
    r.fulfill({
      json: {
        items: paid ? [voucher] : [],
        orders: attempts.length && !paid ? [order] : [],
      },
    }),
  );
  // Keep the first request in flight until both taps have landed.
  let finishTaps!: () => void;
  const tapped = new Promise<void>((resolve) => {
    finishTaps = resolve;
  });
  await page.route('**/v1/client/gift-voucher-orders', async (r) => {
    const req = r.request();
    attempts.push({ key: req.headers()['idempotency-key'], body: req.postDataJSON() });
    // The first request reached the till. Only the response was lost.
    if (attempts.length === 1) {
      await tapped;
      return r.abort('connectionreset');
    }
    return r.fulfill({ status: 201, json: order });
  });
  await page.route('**/v1/client/gift-voucher-orders/order-369/cancel', (r) => {
    paid = true;
    return r.fulfill({
      status: 409,
      json: { error: { code: 'VOUCHER_ORDER_PAID', message: 'Paid' } },
    });
  });

  async function openWallet() {
    await page.goto(app.url);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await openClientTab(page, 'profile');
    await page.getByRole('tab', { name: pl.bonuses.tab, exact: true }).click();
    await page.getByRole('tab', { name: walletWords.pl.vouchers, exact: true }).click();
  }
  await openWallet();
  await button(w.buy).click();
  await button(/^Studio Ola/).click();
  await button(/^200\s*zł$/).click();
  await button(w.next).click();
  const submit = button(/· 200\s*zł$/);
  await expectAuditTextFits(submit);
  await submit.dblclick();
  finishTaps();
  await expect(page.getByRole('alert')).toContainText(pl.error.network);
  expect(attempts).toHaveLength(1);
  await submit.click();
  await expect(page.getByLabel('7 3 1 6')).toHaveText('7316');
  expect(attempts[0]?.key).toMatch(/^[a-zA-Z0-9_-]{8,100}$/);
  const request = {
    key: attempts[0]?.key,
    body: { slug: 'ola', amountGrosze: 20_000, gift: null },
  };
  expect(attempts).toEqual([request, request]);
  await expect(page.locator('body')).not.toContainText('JQXV');
  await button(w.cancel).click();
  await button(w.cancelYes).click();
  await expect(page.getByRole('heading', { name: w.ready, exact: true })).toBeVisible();
  await expect(page.getByText('JQXV KCDZ')).toBeVisible();
  await expect(button(w.cancel)).toHaveCount(0);
  await button(pl.bonuses.tab).click();

  const card = page.getByRole('region', { name: 'Studio Ola · KCDZ' });
  const show = card.getByRole('button', { name: /KCDZ/ });
  await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  await expect(card).not.toContainText('JQXV');
  await show.click();
  await expect(card.getByText('JQXV KCDZ')).toBeVisible();

  // The salon redeems the code at checkout. Reopen the wallet after each visit.
  voucher.uses.unshift({
    id: 'cut',
    date: '2027-01-03',
    serviceName: 'Strzyżenie',
    amountGrosze: 12_345,
  });
  voucher.balanceGrosze = 7_655;
  await page.route('**/v1/client/gift-vouchers', (r) => r.fulfill({ status: 500, json: {} }), {
    times: 1,
  });
  await openWallet();
  await expect(card).toHaveCount(0);
  await button(pl.visits.refresh).click();
  const balance = card.getByText(/^76,55\s*zł$/);
  await expect(balance).toBeVisible();
  await expectAuditTextFits(balance);
  await expect(card).not.toContainText('JQXV');
  const history = card.getByRole('listitem');
  await expect(history).toHaveCount(2);
  await expect(history.first()).toContainText(/Strzyżenie−123,45\s*zł/);
  await show.click();
  await expect(card.getByText('JQXV KCDZ')).toBeVisible();

  voucher.uses.unshift({
    id: 'beard',
    date: '2027-01-10',
    serviceName: 'Broda',
    amountGrosze: 7_655,
  });
  voucher.balanceGrosze = 0;
  voucher.status = 'used';
  await openWallet();
  await expect(card.getByText(pl.voucherCheck.statusUsed, { exact: true })).toBeVisible();
  await expect(card.getByText(/^0\s*zł$/)).toBeVisible();
  await card.getByRole('button', { name: pl.bonuses.showHistory }).click();
  await expect(history).toHaveCount(3);
  await expect(history.nth(0)).toContainText(/Broda−76,55\s*zł/);
  await expect(history.nth(1)).toContainText(/Strzyżenie−123,45\s*zł/);
  await expect(history.nth(2)).toContainText(/200\s*zł/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.route('**/v1/client/gift-vouchers', (r) =>
    r.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED' } } }),
  );
  await openWallet();
  await expect(page.getByRole('textbox', { name: pl.signIn.email, exact: true })).toBeVisible();
  await expect(card).toHaveCount(0);
});
