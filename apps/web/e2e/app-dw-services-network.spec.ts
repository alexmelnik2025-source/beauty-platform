import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

const url = useAuditPreview();
test.use({ locale: 'pl', isMobile: true, viewport: { width: 320, height: 820 } });

test('retries a stalled price list and verifies a lost order response once', async ({ page }) => {
  const t = DICTIONARIES.pl,
    u = t.services;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await installAuditSession(page, 'owner');
  await page.clock.install();
  await page.goto(url());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  const base = '**' + auditBase;
  let reads = 0;
  const orders: string[][] = [];
  let rows = ['Hair', 'Spa'].map((name, sortOrder) => ({
    id: name,
    name,
    sortOrder,
    categoryId: null,
    version: 1,
    staffIds: ['staff'],
    active: true,
    priceGrosze: 2500,
    durationMinutes: 30,
    bufferMinutes: 0,
  }));
  await page.route(base + '/services', (r) => {
    if (++reads === 1) return;
    return r.fulfill({ json: rows });
  });
  await page.route(base + '/staff-prices', (r) =>
    r.fulfill({ json: { prices: [], durations: [] } }),
  );
  await page.route(base + '/service-categories', (r) => r.fulfill({ json: [] }));
  await page.route(base + '/services/order', (r) => {
    const ids: string[] = r.request().postDataJSON().serviceIds;
    orders.push(ids);
    rows = rows.map((row) => ({ ...row, sortOrder: ids.indexOf(row.id) }));
    return r.abort('connectionreset');
  });
  await button(u.open).click();
  await expect.poll(() => reads).toBe(1);
  await page.clock.fastForward(16000);
  const banner = page.getByTestId('offline-banner');
  await banner.getByRole('button', { name: t.offline.retry }).click();
  await button('Hair').click();
  await button(fill(u.down, { name: 'Hair' })).click();
  await expect(page.getByText(u.orderSaved, { exact: true })).toBeVisible();
  await expect(banner).toBeHidden();
  await expect(button(fill(u.up, { name: 'Hair' }))).toBeEnabled();
  expect(orders).toEqual([['Spa', 'Hair']]);
  expect(reads).toBe(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
