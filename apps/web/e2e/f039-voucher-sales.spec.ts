import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 320, height: 800 } });

test('a late list from the first sale keeps both vouchers and their total', async ({ page }) => {
  const responses: Record<string, unknown> = {
    'auth/refresh': { accessToken: 'test' },
    me: { user: { name: 'Anna' }, organizations: [{ id: 'o' }] },
    locations: [{ id: 'l', name: 'Salon', currency: 'PLN', timezone: 'Europe/Warsaw' }],
    permissions: { me: { role: 'owner', access: 'owner', permissions: {} } },
    'gift-voucher-orders': { orders: [] },
  };
  const vouchers: { code: string; amountGrosze: number }[] = [];
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const key = new URL(request.url()).pathname.replace(
      /^\/v1\/(organizations\/o\/(locations\/l\/)?)?/,
      '',
    );
    if (key !== 'gift-vouchers') return route.fulfill({ json: responses[key] ?? [] });
    if (request.method() === 'POST') {
      const voucher = {
        ...request.postDataJSON(),
        id: String(vouchers.length + 1),
        code: vouchers.length ? 'BBBB2222' : 'AAAA1111',
        balanceGrosze: request.postDataJSON().amountGrosze,
        status: 'active',
        soldDate: '2026-12-28',
        paymentMethod: null,
      };
      vouchers.push(voucher);
      return route.fulfill({ json: voucher });
    }
    const snapshot = {
      vouchers: [...vouchers],
      activeBalanceGrosze: vouchers.reduce((sum, v) => sum + v.amountGrosze, 0),
      expiringSoon: { count: 0, until: '2027-01-27' },
    };
    if (snapshot.vouchers.length === 1) {
      await delayed;
    }
    return route.fulfill({ json: snapshot });
  });

  await page.goto('/pl/app/vouchers');
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  const form = page.getByRole('region', { name: 'Nowa karta podarunkowa' });
  const list = page.getByRole('region', { name: 'Sprzedane karty podarunkowe' });
  async function sell(amount: string) {
    await form.getByLabel('Kwota karty podarunkowej').fill(amount);
    await form.getByRole('button', { name: 'Sprzedaj kartę podarunkową' }).click();
  }
  await expect(list).toContainText('Nie sprzedano jeszcze żadnej karty podarunkowej.');
  const firstList = page.waitForRequest(
    (r) => r.method() === 'GET' && r.url().endsWith('/gift-vouchers'),
  );
  await sell('120');
  const pending = await firstList;
  await sell('49,50');
  const total = list.getByText(/Do wykorzystania na ważnych kartach podarunkowych: 169,50\s?zł/);
  await expect(total).toBeVisible();
  const finished = page.waitForEvent('requestfinished', (r) => r === pending);
  release();
  await finished;
  // Allow the response to render before checking the final list.
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
  await expect(list.getByRole('button', { name: 'Pokaż AAAA1111' })).toBeVisible();
  await expect(list.getByRole('button', { name: 'Pokaż BBBB2222' })).toBeVisible();
  await expect(total).toBeVisible();
});
