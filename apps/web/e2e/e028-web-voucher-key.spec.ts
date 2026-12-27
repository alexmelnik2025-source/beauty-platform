import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 320, height: 800 } });

const voucher = {
  id: 'a',
  code: 'ABCDEFGH',
  amountGrosze: 20000,
  balanceGrosze: 20000,
  status: 'active',
  soldDate: '2026-01-01',
  validUntil: null,
  recipient: 'Jan',
  note: null,
  paymentMethod: 'cash',
};

test.beforeEach(async ({ page }) => {
  const responses: Record<string, unknown> = {
    'auth/refresh': { accessToken: 'test' },
    me: { user: { name: 'Anna' }, organizations: [{ id: 'o' }] },
    locations: [{ id: 'l', name: 'Salon', currency: 'PLN', timezone: 'Europe/Warsaw' }],
    permissions: { me: { role: 'owner', access: 'owner', permissions: {} } },
    'gift-vouchers': {
      vouchers: [voucher],
      activeBalanceGrosze: 20000,
      expiringSoon: { count: 0, until: '2026-12-10' },
    },
    'gift-vouchers/a': { voucher, uses: [] },
  };
  await page.route('**/v1/**', (route) => {
    const key = new URL(route.request().url()).pathname.replace(
      /^\/v1\/(organizations\/o\/(locations\/l\/)?)?/,
      '',
    );
    return route.fulfill({ json: responses[key] ?? [] });
  });
  await page.goto('/pl/app/vouchers');
});

test('changing the recipient preserves a colleague’s payment correction', async ({ page }) => {
  await page.getByRole('button', { name: /Pokaż ABCDEFGH/ }).click();
  await page.getByRole('button', { name: 'Zmień kartę podarunkową' }).click();
  const edit = page.getByRole('form', { name: 'Zmień kartę podarunkową ABCDEFGH' });
  await edit.getByLabel('Dla kogo').fill('Ola');
  // Another employee corrected the payment after the editor opened.
  const current = { ...voucher, paymentMethod: 'card' };
  await page.route('**/gift-vouchers/a', (route) => {
    Object.assign(current, route.request().postDataJSON());
    return route.fulfill({ json: current });
  });
  await edit.getByRole('button', { name: 'Zapisz' }).click();
  await expect(edit).toBeHidden();
  expect(current).toMatchObject({ recipient: 'Ola', paymentMethod: 'card' });
});

test('a late redemption response cannot reopen a cancelled voucher', async ({ page }) => {
  await page.getByRole('button', { name: /Pokaż ABCDEFGH/ }).click();
  const card = page.getByRole('group', { name: voucher.code, exact: true });
  const paid = { ...voucher, balanceGrosze: 15000 };
  const cancelled = { ...paid, status: 'cancelled' };
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/gift-vouchers/a/redeem', async (route) => {
    await delayed;
    await route.fulfill({ json: { voucher: paid, uses: [] } });
  });
  let cancellations = 0;
  await page.route('**/gift-vouchers/a/cancel', (route) => {
    cancellations++;
    return route.fulfill({ json: cancelled });
  });
  await page.route('**/gift-vouchers/a', (route) =>
    route.fulfill({ json: { voucher: cancelled, uses: [] } }),
  );
  await card.getByLabel('Kwota do zapłaty kartą podarunkową').fill('50');
  const sent = page.waitForRequest('**/redeem');
  await card.getByRole('button', { name: 'Zapłać kartą podarunkową' }).click();
  await sent;
  await page.getByRole('button', { name: 'Anuluj kartę podarunkową ABCDEFGH' }).click();
  await page.getByRole('button', { name: 'Tak, anuluj' }).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(card).toContainText('Anulowana');
  await expect(page.getByRole('button', { name: 'Tak, anuluj' })).toHaveCount(0);
  const refreshed = page.waitForRequest('**/gift-vouchers');
  release();
  await refreshed;
  expect(cancellations).toBe(1);
  await expect(card).toContainText('Anulowana');
  await expect(card.getByRole('button', { name: 'Zapłać kartą podarunkową' })).toHaveCount(0);
});

test('sale validates limits and changes retry key only for a new amount or recipient', async ({
  page,
}) => {
  const sale = page.getByRole('region', { name: 'Nowa karta podarunkowa' });
  const amount = sale.locator('#voucher-new-amount');
  const recipient = sale.getByLabel(/^Dla kogo/);
  const submit = sale.getByRole('button', { name: 'Sprzedaj kartę podarunkową' });
  const keys: string[] = [];
  const amounts: number[] = [];
  await page.route('**/gift-vouchers', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    keys.push(route.request().headers()['idempotency-key']!);
    amounts.push(route.request().postDataJSON().amountGrosze);
    return route.abort();
  });
  for (const invalid of ['0', '1 000 000']) {
    await amount.fill(invalid);
    await submit.click();
    await expect(amount).toHaveAttribute('aria-invalid', 'true');
  }
  expect(keys).toHaveLength(0);
  for (const [value, name] of [
    ['200', 'Jan'],
    ['200,00', 'Jan'],
    ['200,50', 'Jan'],
    ['200,50', 'Ola'],
  ] as const) {
    await amount.fill(value);
    await recipient.fill(name);
    await submit.click();
    await expect(sale.locator('#voucher-new-error')).toBeVisible();
    await expect(submit).toBeEnabled();
  }
  expect(amounts).toEqual([20000, 20000, 20050, 20050]);
  for (const key of keys) expect(key).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  expect(new Set(keys).size).toBe(3);
});
