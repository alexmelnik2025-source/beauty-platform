import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  installAuditSession,
  useAuditPreview,
  expectAuditTextFits,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';

const url = useAuditPreview();
const v = pl.vouchers;
const path = '**' + auditBase + '/gift-vouchers';
const voucher = {
  id: 'gift',
  code: 'ABCD1234',
  amountGrosze: 20000,
  balanceGrosze: 20000,
  status: 'active',
  soldDate: '2026-12-01',
  validUntil: null,
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });

test.use({ viewport: { width: 320, height: 740 }, isMobile: true });
async function open(page: Page) {
  await page.goto(url());
  await openBusinessMenu(page, v.open);
  const title = page.getByRole('heading', { name: v.open, exact: true });
  await expect(title).toBeVisible();
  const size = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const original = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(original * 2, 1);
}

for (const sale of [true, false]) {
  test(
    (sale ? 'sale' : 'payment') +
      ' retries a lost receipt once with the same key even after a stale read',
    async ({ page }) => {
      await installAuditSession(page, sale ? 'owner' : 'staff');
      const keys: string[] = [];
      const amounts: number[] = [];
      const details = { voucher, uses: [] };
      await page.route(path + '/code/' + voucher.code, (r) => r.fulfill({ json: details }));
      await page.route(sale ? path : path + '/gift/redeem', (r) => {
        const req = r.request();
        if (req.method() === 'GET')
          return r.fulfill({
            json: {
              vouchers: [],
              activeBalanceGrosze: 0,
              expiringSoon: { until: '2027-01-02', count: 0, balanceGrosze: 0 },
            },
          });
        keys.push(req.headers()['idempotency-key'] ?? '');
        amounts.push(req.postDataJSON().amountGrosze);
        if (keys.length === 1 || keys.length === 3)
          return r.fulfill({ status: 504, json: { error: { code: 'TIMEOUT' } } });
        return r.fulfill({ json: sale ? voucher : details });
      });
      await open(page);
      if (sale) await button(page, v.newTitle).click();
      else {
        await field(page, v.code).fill(voucher.code);
        await button(page, v.check).click();
      }
      const amount = field(page, sale ? v.amount : v.payAmount);
      const submit = button(page, sale ? v.sell : v.pay);
      const initial = sale ? '200' : '0,01';
      async function loseReceipt() {
        await amount.fill(initial);
        await submit.click();
        if (sale) await button(page, v.checkedList).click();
        else await expect(amount).toHaveAccessibleDescription('! ' + v.checkPayment);
        await expect(amount).toHaveValue(initial);
      }
      await loseReceipt();
      await amount.fill(sale ? '200,00' : '0.01');
      await submit.click();
      await expect(amount).toHaveValue('');
      await loseReceipt();
      await amount.fill('10,50');
      await submit.click();
      await expect(amount).toHaveValue('');
      const first = sale ? 20000 : 1;
      expect(amounts).toEqual([first, first, first, 1050]);
      for (const key of keys) expect(key).toMatch(/^[a-zA-Z0-9_-]{8,100}$/);
      expect(keys[1]).toBe(keys[0]);
      expect(new Set(keys).size).toBe(3);
      await expectAuditTextFits(submit);
    },
  );
}

test('a cancellation while the card is open stops further payments', async ({ page }) => {
  await installAuditSession(page, 'staff');
  let cancelled = false;
  await page.route(path + '/code/' + voucher.code, (r) =>
    r.fulfill({
      json: { voucher: cancelled ? { ...voucher, status: 'cancelled' } : voucher, uses: [] },
    }),
  );
  await page.route(path + '/gift/redeem', (r) => {
    cancelled = true;
    return r.fulfill({ status: 409, json: { error: { code: 'VOUCHER_CANCELLED' } } });
  });
  await open(page);
  await field(page, v.code).fill(voucher.code);
  await button(page, v.check).click();
  await field(page, v.payAmount).fill('1,50');
  await button(page, v.pay).click();
  await expect(
    page.getByText(voucher.code + ' · ' + v.statusCancelled, { exact: true }),
  ).toBeVisible();
  await expect(button(page, v.pay)).toHaveCount(0);
});
