import { test, expect, type Page } from '@playwright/test';

test.use({ timezoneId: 'America/Los_Angeles', viewport: { width: 320, height: 800 } });
const a = {
  id: 'a',
  code: 'ABCDEFGH',
  balanceGrosze: 1000,
  amountGrosze: 1000,
  status: 'active',
  soldDate: '2026-01-01',
  validUntil: null,
};
const b = { ...a, id: 'b', code: 'BCDEFGHJ' };
const client = {
  id: 'c',
  name: 'Anna Kowalska',
  phone: null,
  email: null,
  tags: [],
  locale: 'pl',
  summary: {},
  visits: [],
  products: { purchases: [] },
};
const transaction = {
  id: 't',
  customer: client,
  createdAt: '2026-06-30T22:15:00Z',
  type: 'adjust',
  points: 1,
  balanceAfter: 1,
};
const program = { version: 1, enabled: true, earnRules: [], cashbackPercent: 5 };
test.beforeEach(async ({ page }) => {
  const responses: Record<string, unknown> = {
    'auth/refresh': { accessToken: 'test' },
    me: { user: { name: 'Anna' }, organizations: [{ id: 'o' }] },
    locations: [{ id: 'l', name: 'Salon', currency: 'PLN', timezone: 'Europe/Warsaw' }],
    permissions: { me: { role: 'owner', access: 'owner', permissions: {} } },
    'loyalty/program': program,
    'loyalty/transactions': [transaction],
    'loyalty/tiers': { tiers: [], basis: 'visits', periodDays: 365 },
    'loyalty/bonus-rules': { rules: [] },
    products: { products: [] },
    services: [{ id: 's', name: 'Broda' }],
    customers: [client],
    'customers/c': client,
    'customers/tags': { tags: [] },
    'customers/segments': {},
    'loyalty/accounts/c': {
      balance: 1,
      lifetimeEarned: 1,
      coupons: [],
      transactions: [transaction],
    },
    'gift-vouchers': {
      vouchers: [a, b],
      activeBalanceGrosze: 2000,
      expiringSoon: { count: 0, until: '2026-12-10' },
    },
    'loyalty/results': {
      from: '2026-04-02',
      to: '2026-07-02',
      wholeSalon: true,
      currencies: [],
      returns: {
        days: 60,
        from: '2026-02-01',
        to: '2026-05-03',
        withBonuses: { clients: 0, returned: 0, percent: null },
        withoutBonuses: { clients: 0, returned: 0, percent: null },
      },
    },
    'gift-vouchers/a': { voucher: a, uses: [] },
    'gift-vouchers/b': { voucher: b, uses: [] },
  };
  await page.route('**/v1/**', (route) => {
    const key = new URL(route.request().url()).pathname.replace(
      /^\/v1\/(organizations\/o\/(locations\/l\/)?)?/,
      '',
    );
    return route.fulfill({
      json:
        responses[key] ??
        (key.includes('guard') ? { history: [], reasons: [], rule: 'salon' } : []),
    });
  });
});

test('history follows the salon clock', async ({ page }) => {
  await page.goto('/pl/app/loyalty');
  await expect(page.locator('[aria-labelledby=loyalty-history] .history')).toContainText('00:15');
});
test('service rules keep the unsaved program and its original version', async ({ page }) => {
  await page.goto('/pl/app/loyalty');
  const rate = page.locator('#loyalty-cashbackPercent');
  await rate.fill('12');
  await page.route('**/loyalty/program', (r) =>
    r.fulfill({ json: { ...program, version: 2, cashbackPercent: 8 } }),
  );
  await page.locator('details:has(#rule-s) > summary').click();
  await page.locator('#rule-s').fill('3');
  await page.locator('form[aria-labelledby=loyalty-rules] button').click();
  await expect(page.locator('form[aria-labelledby=loyalty-rules] [role=status]')).toBeVisible();
  await expect(rate).toHaveValue('12');
  const save = page.waitForRequest(
    (r) => r.method() === 'PUT' && r.url().endsWith('/loyalty/program'),
  );
  await page.locator('form[aria-labelledby=loyalty-settings] button.btn').last().click();
  expect((await save).postDataJSON().version).toBe(1);
});

async function openClient(page: Page) {
  await page.goto('/pl/app/clients');
  await page.getByRole('button', { name: /Anna Kowalska/ }).click();
  return page.locator('input[name=points]');
}
test('client history follows the salon date', async ({ page }) => {
  await openClient(page);
  await expect(page.locator('.history').filter({ hasText: '2026' })).toContainText('1 lip 2026');
});
test('signed decimal adjustment accepts a comma', async ({ page }) => {
  const points = await openClient(page);
  await page.locator('input[name=reason]').fill('Korekta');
  for (const invalid of ['0', '1000.01', '-1000,01']) {
    await points.fill(invalid);
    await page.getByRole('button', { name: 'Zapisz zmianę' }).click();
    await expect(points).toHaveAttribute('aria-invalid', 'true');
  }
  await points.clear();
  await points.pressSequentially('-1,25');
  const save = page.waitForRequest('**/adjustments');
  await page.getByRole('button', { name: 'Zapisz zmianę' }).click();
  expect((await save).postDataJSON().points).toBe(-1.25);
});

test('a late voucher cannot replace the last selection', async ({ page }) => {
  await page.goto('/pl/app/vouchers');
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/gift-vouchers/a', async (route) => {
    await gate;
    await route.fallback();
  });
  const first = page.waitForRequest('**/gift-vouchers/a');
  await page.getByRole('button', { name: /Pokaż ABCDEFGH/ }).click();
  await first;
  await page.getByRole('button', { name: /Pokaż BCDEFGHJ/ }).click();
  const current = page.getByRole('group', { name: b.code });
  await expect(current).toBeVisible();
  const done = page.waitForResponse('**/gift-vouchers/a');
  release();
  await (await done).finished();
  await expect(page.getByRole('group', { name: a.code })).toHaveCount(0);
  await expect(current).toBeVisible();
});
test('payment input belongs to the selected voucher', async ({ page }) => {
  await page.goto('/pl/app/vouchers');
  await page.getByRole('button', { name: /Pokaż ABCDEFGH/ }).click();
  await page.getByRole('group', { name: a.code }).locator('input[inputmode=decimal]').fill('1,25');
  await page.getByRole('button', { name: /Pokaż BCDEFGHJ/ }).click();
  await expect(
    page.getByRole('group', { name: b.code }).locator('input[inputmode=decimal]'),
  ).toHaveValue('');
});

for (const action of ['adjust', 'sell', 'redeem']) {
  test(action + ' locks the form and reuses the key after a lost response', async ({ page }) => {
    let input;
    if (action === 'adjust') {
      input = await openClient(page);
      await page.locator('input[name=reason]').fill('Korekta');
    } else {
      await page.goto('/pl/app/vouchers');
      if (action === 'redeem') await page.getByRole('button', { name: /Pokaż ABCDEFGH/ }).click();
      input =
        action === 'sell'
          ? page.locator('#voucher-new-amount')
          : page.getByRole('group', { name: a.code }).locator('input[inputmode=decimal]');
    }
    const path =
      action === 'adjust' ? '**/adjustments' : action === 'sell' ? '**/gift-vouchers' : '**/redeem';
    const keys: (string | undefined)[] = [];
    await page.route(path, (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      keys.push(route.request().headers()['idempotency-key']);
      if (keys.length === 1) return route.abort();
      return route.fulfill({ json: action === 'sell' ? a : { voucher: a, uses: [] } });
    });
    await input.fill(action === 'sell' ? '10,00' : '0.01');
    const form = input.locator('xpath=ancestor::form[1]');
    const submit = form.locator('button').last();
    await form.evaluate((el) => {
      (el as HTMLFormElement).requestSubmit();
      (el as HTMLFormElement).requestSubmit();
    });
    await expect(form.locator('[role=alert]')).toBeVisible();
    expect(keys).toHaveLength(1);
    await submit.click();
    await expect(input).toHaveValue('');
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    if (action === 'adjust') await page.locator('input[name=reason]').fill('Korekta');
    await input.fill(action === 'sell' ? '10,00' : '0.01');
    await submit.click();
    await expect.poll(() => keys.length).toBe(3);
    expect(keys[2]).not.toBe(keys[0]);
  });
}

for (const screen of ['loyalty', 'vouchers']) {
  test(screen + ' fits a narrow screen at double text size', async ({ page }) => {
    await page.goto('/pl/app/' + screen);
    await expect(
      page.locator(screen === 'loyalty' ? '#loyalty-cashbackPercent' : '#voucher-new-amount'),
    ).toBeVisible();
    await page.addStyleTag({ content: 'html {font-size:200% !important}' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
  });
}
