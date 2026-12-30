import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  installAuditSession,
  useAuditPreview,
  expectAuditTextFits,
} from './audit-business';

const url = useAuditPreview();
const base = '**' + auditBase + '/gift-vouchers';
const voucher = {
  id: 'cu',
  code: 'ABCD1234',
  status: 'active',
  amountGrosze: 5000,
  balanceGrosze: 4000,
  soldDate: '2026-12-21',
  validUntil: null,
  paymentMethod: null,
};
const use = { id: 'old', amountGrosze: 1000, date: voucher.soldDate, time: '10:00' };
const failure = { status: 503, json: { error: { code: 'SERVER_ERROR' } } };

async function target(control: Locator) {
  await expect(control).toBeVisible();
  const box = await control.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
}
async function twice(control: Locator) {
  await target(control);
  await control.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(`${locale} ${width}px`, () => {
      test.use({ locale, viewport: { width, height: 844 }, isMobile: true });
      for (const role of ['owner', 'staff'] as const) {
        test(`${role} checks the ledger after a lost payment receipt`, async ({ page }) => {
          const t = DICTIONARIES[locale];
          const v = t.vouchers;
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          const field = (name: string) => page.getByRole('textbox', { name, exact: true });
          await installAuditSession(page, role);
          let payments = 0,
            sales = 0,
            edits = 0,
            undos = 0,
            cancellations = 0;
          let failRead = false,
            failList = false;
          const sold = { ...voucher, id: 'sold', code: 'EFGH5678' };
          await page.route(base, (route) => {
            if (route.request().method() === 'POST') {
              sales++;
              return width === 390 ? route.abort('connectionreset') : route.fulfill(failure);
            }
            if (failList) {
              failList = false;
              return route.fulfill(failure);
            }
            return route.fulfill({
              json: {
                vouchers: [
                  { ...voucher, status: cancellations ? 'cancelled' : 'active' },
                  ...(sales ? [sold] : []),
                ],
                activeBalanceGrosze: 4000,
                expiringSoon: { until: '2027-01-20', count: 0, balanceGrosze: 0 },
              },
            });
          });
          await page.route(base + '/code/' + voucher.code, (route) => {
            if (failRead) {
              failRead = false;
              return route.fulfill(failure);
            }
            return route.fulfill({
              json: {
                voucher: { ...voucher, balanceGrosze: payments ? 3000 : 4000 },
                uses: payments ? [{ ...use, id: 'new' }, use] : [use],
              },
            });
          });
          await page.route(base + '/cu/redeem', (route) => {
            payments++;
            failRead = true;
            return route.fulfill(failure);
          });
          await page.route(base + '/cu', (route) => {
            edits++;
            return route.fulfill(failure);
          });
          await page.route(base + '/cu/uses/old/undo', (route) => {
            undos++;
            return route.fulfill(failure);
          });
          await page.route(base + '/cu/cancel', (route) => {
            cancellations++;
            failList = true;
            return route.fulfill({ json: { ...voucher, status: 'cancelled' } });
          });
          await page.goto(url());
          await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
          await button(v.open).click();
          const heading = page.getByRole('heading', { name: v.title, exact: true });
          const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
          const original = await size();
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
          expect(await size()).toBeCloseTo(original * 1.3, 1);
          await target(field(v.code));
          await field(v.code).fill(voucher.code);
          await target(button(v.check));
          await button(v.check).click();
          await target(field(v.payAmount));
          await field(v.payAmount).fill('10');
          const undo = page.getByRole('button', { name: v.undoUse });
          const cancel = button(v.cancel + ' ' + voucher.code);
          if (role === 'staff') {
            for (const control of [button(v.newTitle), button(v.edit), undo, cancel])
              await expect(control).toHaveCount(0);
          } else {
            await target(button(v.edit));
            await button(v.edit).click();
            await field(v.recipient).fill('Anna');
            await twice(button(v.editSave));
            await expect(button(v.editSave).locator('../..').getByRole('alert')).toBeVisible();
            await target(undo);
            await undo.click();
            await twice(button(v.undoYes));
            await expect(button(v.undoYes).locator('../..').getByRole('alert')).toBeVisible();
            expect([edits, undos]).toEqual([1, 1]);
            await button(v.back).click();
            await button(v.open).click();
            await expect(field(v.recipient)).toHaveValue('Anna');
            await expect(field(v.payAmount)).toHaveValue('10');
          }
          await twice(button(v.pay));
          await expect(button(t.retry)).toBeVisible();
          await expect(button(v.pay)).toBeDisabled();
          await expect(field(v.payAmount)).toHaveValue('10');
          await expect(field(v.code)).toHaveValue(voucher.code);
          await button(t.retry).click();
          await expect(field(v.payAmount)).toHaveValue('');
          expect(payments).toBe(1);
          if (role === 'staff') return;
          await expect(field(v.recipient)).toHaveValue('Anna');
          await button(v.newTitle).click();
          await field(v.amount).fill('50');
          await twice(button(v.sell));
          await expectAuditTextFits(page.getByText(v.checkSale));
          await expect(button(v.show + ' ' + sold.code)).toBeVisible();
          await expect(button(v.sell)).toBeDisabled();
          await expect(field(v.amount)).toHaveValue('50');
          await button(v.checkedList).click();
          await expect(button(v.sell)).toBeEnabled();
          expect(sales).toBe(1);
          await target(cancel);
          await cancel.click();
          await twice(button(v.cancelYes));
          await expect(button(t.retry)).toBeVisible();
          await expect(
            page.getByText(voucher.code + ' · ' + v.statusCancelled, { exact: true }),
          ).toHaveCount(2);
          await expect(button(v.show + ' ' + sold.code)).toBeVisible();
          await button(t.retry).click();
          await expect(button(t.retry)).toHaveCount(0);
          expect(cancellations).toBe(1);
        });
      }
    });
  }
}

test('a late response cannot change another voucher or confirm a previous payment', async ({
  page,
}) => {
  const t = DICTIONARIES.pl;
  const v = t.vouchers;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  await installAuditSession(page, 'staff');
  const other = { ...voucher, id: 'second', code: 'EFGH5678' };
  await page.route(base + '/code/' + voucher.code, (route) =>
    route.fulfill({
      json: { voucher, uses: [use, { ...use, id: 'reversed', undoneDate: voucher.soldDate }] },
    }),
  );
  await page.route(base + '/code/' + other.code, (route) =>
    route.fulfill({ json: { voucher: other, uses: [] } }),
  );
  const pending: import('@playwright/test').Route[] = [];
  await page.route(base + '/cu/redeem', (route) => {
    pending.push(route);
  });
  await page.goto(url());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(v.open).click();
  await field(v.code).fill(voucher.code);
  await button(v.check).click();
  await field(v.payAmount).fill('10');
  await twice(button(v.pay));
  await expect.poll(() => pending.length).toBe(1);
  await field(v.code).fill(other.code);
  await button(v.check).click();
  await field(v.payAmount).fill('7');
  await pending[0]!.fulfill(failure);
  await expect(field(v.payAmount)).toHaveValue('7');
  await expect(page.getByText(other.code + ' · ' + v.statusActive)).toBeVisible();
  await field(v.code).fill(voucher.code);
  await button(v.check).click();
  await expect(field(v.payAmount)).toHaveAccessibleDescription('! ' + v.checkPayment);
  await expect(field(v.payAmount)).toHaveValue('10');
  expect(pending).toHaveLength(1);
});
