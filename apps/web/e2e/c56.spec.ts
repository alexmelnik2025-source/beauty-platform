import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';

test.use({ timezoneId: 'America/New_York', viewport: { width: 320, height: 780 } });
const location = { id: 'loc', name: 'Salon', timezone: 'Europe/Warsaw', currency: 'PLN' };
const staff = ['Anna', 'Ewa'].map((id) => ({
  id,
  staffId: id,
  displayName: id,
  active: true,
  commissionPercent: 40,
  productCommissionPercent: 5,
}));
async function cabinet(page: Page, role = 'staff', payouts: number[] = []) {
  const total = payouts.reduce((sum, n) => sum + n, 0);
  await page.clock.setFixedTime(new Date('2026-12-31T23:15:00Z'));
  await page.route('**/v1/**', (route) => {
    const url = new URL(route.request().url());
    const data: Record<string, unknown> = {
      refresh: { accessToken: 'test' },
      me: { user: { id: 'me', name: 'Test' }, organizations: [{ id: 'org', name: 'Salon' }] },
      locations: [location],
      permissions: {
        me: {
          role,
          access: role === 'owner' ? 'owner' : 'specialist',
          permissions: { viewOwnEarnings: true },
        },
      },
      staff,
      'rate-steps': { staff },
      'my-statement': {
        staffName: url.searchParams.get('month'),
        visits: 1,
        revenueGrosze: 123456789,
        commissionPercent: 45.5,
        commissionGrosze: 56172839,
        tipsGrosze: 0,
        payoutGrosze: 56172839,
        currency: 'PLN',
      },
      reports: {
        location,
        payouts: payouts.map((amount, i) => ({
          staffId: staff[i]!.id,
          name: staff[i]!.displayName,
          servicesCount: 1,
          revenueGrosze: amount * 2,
          commissionPercent: 50,
          commissionGrosze: amount,
          productCommissionGrosze: 0,
          tipsGrosze: 0,
          payoutGrosze: amount,
        })),
        staff: [],
        categories: [],
        services: [],
        topClients: [],
        scope: 'location',
        from: url.searchParams.get('from'),
        to: url.searchParams.get('to'),
        totals: {
          visits: payouts.length,
          revenueGrosze: total * 2,
          completed: payouts.length,
          paid: payouts.length,
          averageTicketGrosze: 0,
          upcoming: 0,
          noShow: 0,
          cancelledByClient: 0,
          cancelledBySalon: 0,
          clients: 0,
          newClients: 0,
          online: 0,
        },
        amounts: {
          turnoverGrosze: total * 2,
          commissionsGrosze: total,
          tipsDueGrosze: 0,
          payoutGrosze: total,
        },
        ownerEarningsGrosze: 0,
        products: { quantity: 0, totalGrosze: 0 },
        series: [],
        weekdays: [],
        payments: [],
        busyHours: [],
        tillCloses: { days: [] },
        idleProducts: { items: [] },
        unbookedServices: [],
        tips: { totalGrosze: 0 },
        writeOffs: {},
        deliveries: {},
        stocktakes: {},
        giftVouchers: {},
        channels: {},
        discounts: {},
        leadTime: {},
        cancelNotice: {},
        marketing: {},
        newcomers: {},
        rebooking: {},
        returnInterval: {},
      },
    };
    return route.fulfill({ json: data[url.pathname.split('/').pop()!] ?? [] });
  });
}
async function largeText(page: Page) {
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
}
for (const query of ['', '?month=2026-13', '?month=bad']) {
  test('salon month ' + query, async ({ page }) => {
    await cabinet(page);
    const request = page.waitForRequest('**/my-statement?*');
    await page.goto('/pl/app/statement' + query + (query ? '&' : '?') + 'staffId=other');
    expect(new URL((await request).url()).search).toBe('?month=2026-12');
    await expect(page.getByTestId('statement-payout')).toContainText('561 728,39');
    await largeText(page);
  });
}
test('clearing month hides previous pay', async ({ page }) => {
  await cabinet(page);
  await page.goto('/pl/app/statement?month=2026-09');
  await expect(page.getByTestId('statement')).toBeVisible();
  await page.getByTestId('statement-month').fill('');
  await expect(page.getByTestId('statement')).toHaveCount(0);
});
test('late statement cannot replace the selected month', async ({ page }) => {
  await cabinet(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/my-statement?month=2026-09', async (route) => {
    await gate;
    await route.fallback();
  });
  const first = page.waitForRequest('**/my-statement?month=2026-09');
  await page.goto('/pl/app/statement?month=2026-09');
  await first;
  await page.getByTestId('statement-month').fill('2026-10');
  const table = page.getByTestId('statement');
  await expect(table).toContainText('2026-10');
  const done = page.waitForResponse('**/my-statement?month=2026-09');
  release();
  await (await done).finished();
  await expect(table).not.toContainText('2026-09');
});
test('failed period does not keep old totals', async ({ page }) => {
  await cabinet(page, 'owner');
  await page.goto('/pl/app/reports');
  await expect(page.getByTestId('report-totals')).toBeVisible();
  await page.route('**/reports?*', (route) => route.fulfill({ status: 500, json: {} }));
  await page.locator('.tabs button').nth(2).click();
  await expect(page.getByTestId('report-totals')).toHaveCount(0);
});
test('saving only edited percentages preserves another draft', async ({ page }) => {
  await cabinet(page, 'owner');
  await page.route('**/commissions/Anna', (route) =>
    route.fulfill({
      json: {
        staff: [{ ...staff[0], commissionPercent: 45.5, productCommissionPercent: 8 }, staff[1]],
      },
    }),
  );
  await page.goto('/pl/app/reports');
  await expect(page.locator('#commission-Anna')).toBeVisible();
  await page.locator('#commission-Anna').fill('45,5');
  await page.locator('#commission-Ewa').fill('45.5');
  const request = page.waitForRequest('**/commissions/Anna');
  await page.locator('.commission-row button').first().click();
  await expect(page.locator('#product-commission-Anna')).toHaveValue('8');
  expect.soft((await request).postDataJSON()).toEqual({ commissionPercent: 45.5 });
  await expect(page.locator('#commission-Ewa')).toHaveValue('45.5');
  await page.route('**/commissions/Ewa', (route) => route.fulfill({ json: { staff } }));
  const second = page.waitForRequest('**/commissions/Ewa');
  await page.locator('.commission-row button').nth(1).click();
  expect((await second).postDataJSON()).toEqual({ commissionPercent: 45.5 });
  await largeText(page);
});
test('large statement fits at double text size', async ({ page }) => {
  await cabinet(page, 'owner');
  await page.goto('/pl/app/statement?month=2026-10');
  await expect(page.getByTestId('statement')).toBeVisible();
  await largeText(page);
});
test('empty team finishes loading', async ({ page }) => {
  await cabinet(page, 'owner');
  await page.route('**/locations/loc/staff', (route) => route.fulfill({ json: [] }));
  await page.goto('/pl/app/statement');
  await expect(page.locator('.page .note')).toBeVisible();
});
test('report fits at double text size', async ({ page }) => {
  await cabinet(page, 'owner');
  await page.goto('/pl/app/reports');
  await expect(page.getByTestId('commission-list')).toBeVisible();
  await largeText(page);
});

test('payout CSV keeps the period and amounts shown per specialist', async ({ page }) => {
  await cabinet(page, 'owner', [123456789, 12]);
  const csv = 'Anna;1234567,89\nEwa;0,12';
  await page.route('**/payout-csv?*', (route) =>
    route.fulfill({ contentType: 'text/csv', body: csv }),
  );
  await page.goto('/pl/app/reports');
  await expect(page.getByTestId('report-team-payouts')).toContainText('1 234 568,01');
  const rows = page.getByTestId('report-payouts').locator('li');
  await expect(rows.nth(0)).toContainText('1 234 567,89');
  await expect(rows.nth(1)).toContainText('0,12');
  const download = page.waitForEvent('download');
  const request = page.waitForRequest('**/payout-csv?*');
  await page.getByRole('button', { name: 'CSV wypłat' }).click();
  expect(Object.fromEntries(new URL((await request).url()).searchParams)).toEqual({
    from: '2027-01-01',
    to: '2027-01-01',
    locale: 'pl',
  });
  expect(await readFile(await (await download).path(), 'utf8')).toBe(csv);
  await largeText(page);
});
test('revenue steps stay read-only and are never submitted from the cabinet', async ({ page }) => {
  await cabinet(page, 'owner');
  await page.route('**/rate-steps', (route) =>
    route.fulfill({
      json: {
        staff: [
          {
            ...staff[0],
            ratePlan: {
              steps: [
                { fromGrosze: 100, percent: 45 },
                { fromGrosze: 0, percent: 55 },
              ],
            },
          },
        ],
      },
    }),
  );
  await page.route('**/commissions/Anna', (route) => route.fulfill({ json: { staff } }));
  await page.goto('/pl/app/reports');
  await page.locator('#product-commission-Anna').fill('10');
  await expect(page.locator('#commission-Anna')).toHaveCount(0);
  const request = page.waitForRequest('**/commissions/Anna');
  await page.locator('.commission-row button').first().click();
  expect((await request).postDataJSON()).toEqual({ productCommissionPercent: 10 });
});
test('changing period keeps unsaved rates', async ({ page }) => {
  await cabinet(page, 'owner');
  await page.goto('/pl/app/reports');
  await page.locator('#commission-Ewa').fill('45.5');
  const refreshed = page.waitForResponse('**/reports?from=2026-12-01*');
  await page.locator('.tabs button').nth(2).click();
  await refreshed;
  await expect(page.locator('#commission-Ewa')).toHaveValue('45.5');
});
test('two editors submit independent changes to the same specialist', async ({ page, context }) => {
  const other = await context.newPage();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const writes: unknown[] = [];
  for (const tab of [page, other]) {
    await cabinet(tab, 'owner');
    await tab.route('**/commissions/Anna', async (route) => {
      writes.push(route.request().postDataJSON());
      if (writes.length === 2) release();
      await gate;
      await route.fulfill({
        json: { staff: [{ ...staff[0], commissionPercent: 45.5, productCommissionPercent: 8 }] },
      });
    });
    await tab.goto('/pl/app/reports');
  }
  await page.locator('#commission-Anna').fill('45,5');
  await other.locator('#product-commission-Anna').fill('8');
  await Promise.all(
    [page, other].map((tab) => tab.locator('.commission-row button').first().click()),
  );
  await Promise.all(
    [page, other].map((tab) => expect(tab.locator('.commission-row [role=status]')).toBeVisible()),
  );
  expect(writes).toEqual(
    expect.arrayContaining([{ commissionPercent: 45.5 }, { productCommissionPercent: 8 }]),
  );
});
