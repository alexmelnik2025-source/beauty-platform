import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';

import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });

test('retry a stalled list and verify a lost pickup response without repeating the sale', async ({
  page,
}) => {
  await page.clock.install();
  await installAuditSession(page, 'owner');
  const endpoint = '**' + auditBase + '/shop/orders';
  const order = {
    id: 'ab12cd34',
    name: 'Ewa',
    status: 'accepted',
    pickupAt: '2027-01-12T10:00:00Z',
    pickupTimezone: 'Europe/Warsaw',
    items: [{ name: 'Maska', quantity: 1 }],
    currency: 'PLN',
    totalGrosze: 2500,
  };
  let reads = 0;
  let writes = 0;
  await page.route('**' + auditBase + '/shop/reservations?*', (route) =>
    route.fulfill({ json: { currency: 'PLN', orders: [] } }),
  );
  await page.route(endpoint, (route) => {
    if (++reads === 1) return;
    return route.fulfill({ json: { orders: [order] } });
  });
  await page.route(endpoint + '/' + order.id + '/status', (route) => {
    writes++;
    expect(route.request().postDataJSON().status).toBe('delivered');
    order.status = 'delivered';
    return route.abort('failed');
  });
  await page.goto(url());
  const o = pl.businessMenu.orders;
  await openBusinessMenu(page, o.title);
  await expect.poll(() => reads).toBe(1);
  await page.clock.fastForward(31000);
  const banner = page.getByTestId('offline-banner');
  await expect(banner.getByRole('alert')).toHaveText(pl.offline.title);
  await banner.getByRole('button', { name: pl.offline.retry }).click();
  const hand = page.getByRole('button', {
    name: /#AB12CD34/,
  });
  await expect(hand).toBeEnabled();
  await expect(banner).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await hand.click();
  expect(writes).toBe(0);
  await page.getByRole('radio', { name: pl.visit.paymentMethods.cash, exact: true }).click();
  await page
    .getByRole('button', { name: o.confirmHand, exact: true })
    .evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
  await expect(page.getByText(o.emptyOpen, { exact: true })).toBeVisible();
  await expect(hand).toHaveCount(0);
  await expect(banner).toHaveCount(0);
  expect(reads).toBe(3);
  expect(writes).toBe(1);
});
