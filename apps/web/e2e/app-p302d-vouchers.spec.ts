import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { orderWords } from '../../mobile-business/src/voucherOrders';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const t = DICTIONARIES.pl;
const w = orderWords.pl;
const orders = [4821, 4796].map((number) => ({
  id: String(number),
  number,
  clientName: 'Adam Demo',
  amountGrosze: 20000,
  gift: false,
  date: '2026-12-27',
  time: '12:40',
  status: 'waiting',
}));
const settings = {
  enabled: true,
  presetsGrosze: [10000, 20000, 30000, 40000],
  minGrosze: 5000,
  maxGrosze: 200000,
};
test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.route('**' + auditBase + '/gift-voucher-orders', (r) =>
    r.fulfill({ json: { currency: 'PLN', orders } }),
  );
  await page.route('**' + auditBase + '/gift-voucher-settings', (r) =>
    r.fulfill({ json: settings }),
  );
  await page.route('**' + auditBase + '/gift-vouchers', (r) =>
    r.fulfill({
      json: {
        vouchers: [],
        activeBalanceGrosze: 0,
        expiringSoon: { until: '2027-01-26', count: 0, balanceGrosze: 0 },
      },
    }),
  );
  await page.goto(url());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await page.getByRole('button', { name: t.vouchers.open, exact: true }).click();
  await expect(page.getByRole('textbox', { name: w.search })).toBeVisible();
});
test('payment controls distinguish identical names and amounts', async ({ page }) => {
  const take = page.getByRole('button', { name: new RegExp('^' + w.take) });
  await expect(take).toHaveCount(2);
  for (const [i, order] of orders.entries()) {
    await expect(take.nth(i)).toHaveAccessibleName(new RegExp(String(order.number)));
    const box = await take.nth(i).boundingBox();
    expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
  }
  await take.last().click();
  await expect(page.getByText('Adam Demo · № 4796')).toBeVisible();
});
test('empty search reports zero matching orders and still allows code lookup', async ({ page }) => {
  const search = page.getByRole('textbox', { name: w.search });
  await search.fill('9876');
  await expect(page.getByRole('button', { name: t.vouchers.check, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: fill(w.waiting, { n: '0 / 2' }) })).toBeVisible();
  await search.fill('');
  await expect(
    page.getByRole('heading', { name: fill(w.waiting, { n: '2' }), exact: true }),
  ).toBeVisible();
});
test('preset amounts fit at twice the text size', async ({ page }) => {
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expectAuditTextFits(page.getByText(w.amounts + ': 100, 200, 300, 400'));
});
test('editing a limit keeps the duplicate amount error on its field', async ({ page }) => {
  await page.getByRole('button', { name: t.rights.change + ': ' + w.amounts }).click();
  const amounts = page.getByRole('textbox', { name: w.amountsField });
  await amounts.fill('100, 100');
  await page.getByRole('button', { name: t.rights.save, exact: true }).click();
  await expect(amounts).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('textbox', { name: w.min }).fill('60');
  await expect(amounts).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText(w.amountsWrong)).toBeVisible();
  await amounts.fill('100, 200');
  await expect(page.getByText(w.amountsWrong)).toHaveCount(0);
});
test('a double press records one payment for the selected order', async ({ page }) => {
  const payments: string[] = [];
  await page.route('**' + auditBase + '/gift-voucher-orders/*/pay', (r) => {
    payments.push(new URL(r.request().url()).pathname.split('/').at(-2)!);
    return r.fulfill({ json: { ...orders[1], status: 'paid' } });
  });
  await page
    .getByRole('button', { name: new RegExp('^' + w.take) })
    .last()
    .click();
  await page.getByRole('radio', { name: 'BLIK' }).click();
  await page.getByRole('button', { name: /^Zapłacono/ }).evaluate((el) => {
    (el as HTMLElement).click();
    (el as HTMLElement).click();
  });
  await expect(page.getByRole('status')).toContainText('Adam Demo');
  expect(payments).toEqual(['4796']);
});
