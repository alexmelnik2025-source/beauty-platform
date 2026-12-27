import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true });

test('failed refresh replaces empty orders with retry at 200% text', async ({ page }) => {
  const app = await serveApp('mobile-client');
  try {
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'p302l'));
    await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
    await page.route('**/v1/client/me', (route) =>
      route.fulfill({ json: { email: 'l@example.test', locale: 'pl' } }),
    );
    await page.route('**/v1/client/appointments?*', (route) =>
      route.fulfill({ json: { items: [] } }),
    );
    await page.route('**/v1/client/waitlist', (route) => route.fulfill({ json: { items: [] } }));
    let calls = 0;
    await page.route('**/v1/client/shop/orders', (route) =>
      ++calls === 2 ? route.abort('internetdisconnected') : route.fulfill({ json: { orders: [] } }),
    );
    await page.goto(app.url);
    await openClientTab(page, 'visits');
    const orders = page.getByRole('tab', { name: visitCopy.pl.ordersTab, exact: true });
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await orders.click();
    const empty = page.getByText(pl.shipping.empty, { exact: true });
    await expect(empty).toBeVisible();
    const refresh = page.getByRole('button', { name: pl.visits.refresh, exact: true });
    await refresh.evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
    const retry = page.getByRole('button', { name: pl.retry, exact: true });
    await expect(retry).toBeVisible();
    await expect(page.getByRole('alert')).toHaveText(pl.error.network);
    for (const control of [orders, retry]) {
      const box = (await control.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
    }
    expect(calls).toBe(2);
    await expect(empty).toHaveCount(0);
    await retry.click();
    await expect(empty).toBeVisible();
    await expect(retry).toHaveCount(0);
  } finally {
    app.server.close();
  }
});
