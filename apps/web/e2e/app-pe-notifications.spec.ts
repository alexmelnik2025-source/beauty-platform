import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 740 }, locale: 'pl-PL' });

const day = '2026-12-01';
const alerts = pl.notifications.alerts;
for (const [type, title, endpoint] of [
  ['summary.morning', alerts.morning, '/calendar?from=' + day + '&to=' + day],
  ['shop.low_stock', alerts.lowStock, '/products'],
  ['shop.order_new', alerts.orderNew, '/shop/orders'],
  ['shop.order_cancelled', alerts.orderCancelled, '/shop/orders'],
  ['shop.sync_failed', alerts.syncFailed, '/shop/integrations/base'],
  ['appointment.product_added', alerts.productAdded, '/appointments/visit'],
  ['appointment.awaiting_approval', alerts.approval, '/appointments/visit'],
  ['visits.unclosed', alerts.unclosed.replace('{n}', '1'), '/appointments/visit'],
] as const) {
  test(type + ' opens its destination from the inbox', async ({ page }) => {
    await installAuditSession(page, 'owner');
    await page.route('**/v1/me/notifications?*', (route) =>
      route.fulfill({
        json: [
          {
            id: 'notice',
            organizationId: 'org',
            read: true,
            type,
            appointmentId: type.startsWith('appointment.') ? 'visit' : null,
            createdAt: day + 'T09:00:00Z',
            data: {
              locationId: 'loc',
              date: day,
              time: '09:00',
              products: ['Pomada ×2'],
              visits: [
                {
                  appointmentId: 'visit',
                  time: '09:00',
                  serviceName: 'Strzyżenie',
                  staffName: 'Anna',
                },
              ],
            },
          },
        ],
      }),
    );
    await page.goto(app.url);
    await openBusinessMenu(page, pl.notifications.open);
    const row = page.getByRole('button', { name: new RegExp('^' + title) });
    await expect(row).toBeVisible();
    await expect(row).not.toHaveAccessibleName(/undefined/);
    const request = page.waitForRequest((req) => req.url().includes(auditBase + endpoint));
    await row.click();
    await request;
    await expect(page.getByRole('list', { name: pl.notifications.title })).toHaveCount(0);
  });
}
