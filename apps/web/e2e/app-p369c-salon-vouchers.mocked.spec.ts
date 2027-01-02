import { expect, test } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { orderWords, voucherMoney } from '../../mobile-business/src/voucherOrders';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const v = pl.vouchers;
const w = orderWords.pl;
const base = '**' + auditBase;
const orders = base + '/gift-voucher-orders';
const list = base + '/gift-vouchers';

test.use({
  viewport: { width: 320, height: 844 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
});

test('an order paid elsewhere moves from search into the empty voucher list and opens after reconnecting', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const selected = {
    id: 'selected',
    number: 4821,
    clientName: 'Łucja Żak',
    amountGrosze: 15000,
    gift: false,
    date: '2027-01-02',
    time: '10:25',
    status: 'waiting',
  };
  const other = { ...selected, id: 'other', number: 4822, clientName: 'Laura Nowak' };
  const voucher = {
    id: 'issued',
    code: 'JQXVKCDZ',
    status: 'active',
    soldDate: selected.date,
    amountGrosze: selected.amountGrosze,
    balanceGrosze: selected.amountGrosze,
    validUntil: null,
  };
  const attempts: string[] = [];
  await page.route(base + '/gift-voucher-settings', (r) =>
    r.fulfill({
      json: {
        enabled: true,
        presetsGrosze: [10000, 15000],
        minGrosze: 5000,
        maxGrosze: 50000,
      },
    }),
  );
  await page.route(list, (r) =>
    r.fulfill({
      json: {
        vouchers: attempts.length ? [voucher] : [],
        activeBalanceGrosze: attempts.length ? voucher.balanceGrosze : 0,
        expiringSoon: { until: '2027-02-01', count: 0, balanceGrosze: 0 },
      },
    }),
  );
  await page.route(orders, (r) =>
    r.fulfill({
      json: {
        currency: 'PLN',
        orders: attempts.length ? [other] : [other, selected],
      },
    }),
  );
  await page.route(
    orders,
    (r) =>
      r.fulfill({
        status: 500,
        json: { error: { code: 'INTERNAL_ERROR', message: 'Unavailable' } },
      }),
    { times: 1 },
  );
  await page.route(orders + '/*/pay', (r) => {
    attempts.push(new URL(r.request().url()).pathname);
    return r.fulfill({
      status: 409,
      json: { error: { code: 'VOUCHER_ORDER_PAID', message: 'Already paid' } },
    });
  });
  let reads = 0;
  await page.route(list + '/' + voucher.id, (r) => {
    reads++;
    if (reads === 1) return r.abort('internetdisconnected');
    if (reads === 2)
      return r.fulfill({
        status: 401,
        json: { error: { code: 'UNAUTHORIZED', message: 'Expired' } },
      });
    return r.fulfill({ json: { voucher, uses: [] } });
  });

  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto(preview());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  await button(v.open).click();
  const empty = page.getByText(v.empty, { exact: true });
  await expectAuditTextFits(empty);
  await expect(page.getByText(w.ordersFailed)).toBeVisible();
  await button(pl.retry + ': ' + w.item).click();
  const search = page.getByRole('textbox', { name: w.search, exact: true });
  const take = page.getByRole('button', { name: new RegExp('^' + w.take) });
  await expect(take).toHaveCount(2);
  await expect(page.getByText(w.ordersFailed)).toHaveCount(0);
  await search.fill('nr 4822');
  await expect(take).toHaveCount(1);
  await expect(take).toHaveAccessibleName(/Laura Nowak/);
  await search.fill('lucja zak');
  await expect(take).toHaveCount(1);
  await expect(take).toHaveAccessibleName(/Łucja Żak/);
  await expect(empty).toBeVisible();
  await take.click();
  await expectAuditTextFits(page.getByText('Łucja Żak · № 4821'));
  await page.getByRole('radio', { name: 'BLIK' }).click();
  const amount = voucherMoney(selected.amountGrosze, 'PLN', 'pl');
  await button(fill(w.paid, { amount })).evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });

  await expectAuditTextFits(page.getByText(w.alreadyPaid));
  await expect(search).toHaveValue('');
  await expect(take).toHaveCount(1);
  await expect(take).toHaveAccessibleName(/Laura Nowak/);
  const show = button(v.show + ' ' + voucher.code);
  await expect(show).toBeVisible();
  await expect(empty).toHaveCount(0);
  await show.click();
  await expect(search).toHaveValue(voucher.code);
  await expect(page.getByTestId('offline-banner')).toBeVisible();
  const refresh = page.waitForResponse('**/v1/auth/refresh');
  await button(pl.retry).click();
  expect((await refresh).ok()).toBe(true);
  // The opened card and its row in the list.
  await expect(page.getByText(voucher.code + ' · ' + v.statusActive)).toHaveCount(2);
  await expect(page.getByTestId('offline-banner')).toHaveCount(0);
  expect(reads).toBe(3);
  expect(attempts).toEqual([auditBase + '/gift-voucher-orders/' + selected.id + '/pay']);
});
