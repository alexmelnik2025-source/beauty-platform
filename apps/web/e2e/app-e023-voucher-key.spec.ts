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
        const { amountGrosze } = req.postDataJSON();
        const sold = { ...voucher, amountGrosze, balanceGrosze: amountGrosze };
        return r.fulfill({ json: sale ? sold : details });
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

type Kind = 'sale' | 'payment';
/** A salon that can apply an operation and lose its answer. `applied` is what the server stored. */
async function salon(page: Page, kind: Kind) {
  await installAuditSession(page, kind === 'sale' ? 'owner' : 'staff');
  const server = { keys: [] as string[], applied: 0, visible: 0, lose: true, listed: false };
  const list = () => ({
    vouchers: Array.from({ length: server.visible }, (_, i) => ({
      ...voucher,
      id: 'sold' + (server.visible - i),
      code: 'SOLD000' + (server.visible - i),
    })),
    activeBalanceGrosze: 20000 * server.visible,
    expiringSoon: { until: '2027-01-02', count: 0, balanceGrosze: 0 },
  });
  const details = () => ({
    voucher: { ...voucher, balanceGrosze: 20000 - 5000 * server.visible },
    uses: Array.from({ length: server.visible }, (_, i) => ({
      id: 'use' + i,
      amountGrosze: 5000,
      date: '2026-12-01',
      time: '10:00',
      note: null,
      byName: 'Anna',
      undoneDate: null,
      undoneByName: null,
      appointmentId: null,
    })),
  });
  const replies = new Map<string, unknown>();
  await page.route(path + '/code/' + voucher.code, (r) => r.fulfill({ json: details() }));
  await page.route(kind === 'sale' ? path : path + '/gift/redeem', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: list() });
    const key = r.request().headers()['idempotency-key'] ?? '';
    server.keys.push(key);
    const { amountGrosze } = r.request().postDataJSON();
    // As the API does: a known key replays the answer and applies nothing.
    const replayed = replies.has(key);
    if (!replayed) {
      server.applied++;
      if (!server.lose || server.listed) server.visible = server.applied;
      replies.set(
        key,
        kind === 'sale'
          ? {
              ...voucher,
              id: 'sold' + server.applied,
              code: 'SOLD000' + server.applied,
              amountGrosze,
              balanceGrosze: amountGrosze,
            }
          : details(),
      );
    }
    if (server.lose) return r.fulfill({ status: 504, json: { error: { code: 'TIMEOUT' } } });
    return r.fulfill({ json: replies.get(key) });
  });
  return server;
}
async function openForm(page: Page, kind: Kind) {
  if (kind === 'sale') await button(page, v.newTitle).click();
  else {
    await field(page, v.code).fill(voucher.code);
    await button(page, v.check).click();
  }
  return {
    amount: field(page, kind === 'sale' ? v.amount : v.payAmount),
    submit: button(page, kind === 'sale' ? v.sell : v.pay),
  };
}
async function reopen(page: Page) {
  await button(page, v.back).click();
  await button(page, v.open).click();
}

test('found in the list, then an identical second sale is a new sale', async ({ page }) => {
  const server = await salon(page, 'sale');
  await open(page);
  const { amount, submit } = await openForm(page, 'sale');
  await expect(page.getByText(v.empty)).toBeVisible();
  await amount.fill('200');
  // The first sale is applied, its answer is lost, and the list shows it at once.
  server.listed = true;
  await submit.click();
  await expect(button(page, v.show + ' SOLD0001')).toBeVisible();
  server.lose = false;
  await button(page, v.checkedList).click();
  await submit.click();
  await expect(amount).toHaveValue('');
  await expect(page.getByText(v.sold.replace('{code}', 'SOLD0002'))).toBeVisible();
  expect(server.applied).toBe(2);
  expect(server.keys[1]).not.toBe(server.keys[0]);
});

test('a sale the list shows only later asks to check the list again and is not retried', async ({
  page,
}) => {
  const server = await salon(page, 'sale');
  await open(page);
  const { amount, submit } = await openForm(page, 'sale');
  await expect(page.getByText(v.empty)).toBeVisible();
  await amount.fill('200');
  await submit.click();
  await button(page, v.checkedList).click();
  await expect(submit).toBeEnabled();
  server.visible = 1;
  server.lose = false;
  await reopen(page);
  await expect(button(page, v.show + ' SOLD0001')).toBeVisible();
  await button(page, v.newTitle).click();
  await expect(submit).toBeDisabled();
  await button(page, v.checkedList).click();
  await submit.click();
  await expect(page.getByText(v.sold.replace('{code}', 'SOLD0002'))).toBeVisible();
  expect(server.applied).toBe(2);
  expect(server.keys[1]).not.toBe(server.keys[0]);
});

test('a payment the history shows later is confirmed, and an identical second one is taken', async ({
  page,
}) => {
  const server = await salon(page, 'payment');
  await open(page);
  const { amount, submit } = await openForm(page, 'payment');
  await amount.fill('50');
  await submit.click();
  await expect(amount).toHaveAccessibleDescription('! ' + v.checkPayment);
  await expect(amount).toHaveValue('50');
  server.visible = 1;
  server.lose = false;
  await button(page, v.check).click();
  await expect(page.getByRole('status')).toContainText('150,00');
  await expect(amount).toHaveValue('');
  await amount.fill('50');
  await submit.click();
  await expect(page.getByRole('status')).toContainText('100,00');
  expect(server.applied).toBe(2);
  expect(server.keys[1]).not.toBe(server.keys[0]);
});

for (const kind of ['sale', 'payment'] as const) {
  test('a genuine ' + kind + ' retry keeps its key after an app restart', async ({ page }) => {
    const server = await salon(page, kind);
    await open(page);
    let { amount, submit } = await openForm(page, kind);
    if (kind === 'sale') await expect(page.getByText(v.empty)).toBeVisible();
    await amount.fill('50');
    await submit.click();
    if (kind === 'sale') await expect(button(page, v.checkedList)).toBeEnabled();
    else await expect(amount).toHaveAccessibleDescription('! ' + v.checkPayment);
    server.lose = false;
    await open(page);
    ({ amount, submit } = await openForm(page, kind));
    await expect(amount).toHaveValue('50');
    if (kind === 'sale') await button(page, v.checkedList).click();
    await submit.click();
    await expect(amount).toHaveValue('');
    expect(server.keys).toHaveLength(2);
    expect(server.keys[1]).toBe(server.keys[0]);
    expect(server.applied).toBe(1);
  });

  test('clearing the ' + kind + ' form ends the unfinished one', async ({ page }) => {
    const server = await salon(page, kind);
    await open(page);
    const { amount, submit } = await openForm(page, kind);
    if (kind === 'sale') await expect(page.getByText(v.empty)).toBeVisible();
    await amount.fill('50');
    await submit.click();
    if (kind === 'sale') await button(page, v.checkedList).click();
    else await expect(amount).toHaveAccessibleDescription('! ' + v.checkPayment);
    server.lose = false;
    await amount.fill('');
    await amount.fill('50');
    await submit.click();
    await expect(amount).toHaveValue('');
    expect(server.keys[1]).not.toBe(server.keys[0]);
  });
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
