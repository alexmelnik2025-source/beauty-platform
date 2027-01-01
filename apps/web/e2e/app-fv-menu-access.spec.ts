import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';
import { ordersTab } from './shop-screens';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());

for (const language of ['pl', 'en'] as const) {
  for (const width of [320, 390]) {
    test.describe(`${language} at ${width}px`, () => {
      test.use({ locale: language, viewport: { width, height: 800 }, isMobile: true });
      for (const level of ['owner', 'reception', 'specialist'] as const) {
        test(`${level} sees their shelves and shortcuts`, async ({ page }) => {
          await installAuditSession(page, level === 'owner' ? 'owner' : 'staff', {
            frontDesk: level === 'reception',
          });
          await page.route('**/v1/me/notifications/unread-count*', (route) =>
            route.fulfill({ json: { unread: 3 } }),
          );
          await page.route('**/shop/reservations?status=*', (route) =>
            route.fulfill({ json: { currency: 'PLN', orders: [], openCount: 0 } }),
          );
          await page.route('**/locations/loc/shop/orders', (route) =>
            route.fulfill({ json: { orders: [] } }),
          );
          const t = DICTIONARIES[language];
          const m = t.businessMenu;
          await Promise.all([
            page.waitForResponse('**/v1/organizations/org/locations'),
            page.goto(app.url),
          ]);
          const tab = (name: string) => page.getByRole('tab', { name, exact: true });
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          await tab(t.navigation.more).click();
          // The team's menu starts with the person and their work, the owner's with the salon.
          const heading = (name: string) => page.getByRole('heading', { name, exact: true });
          await expect(heading(level === 'owner' ? 'Studio DR' : 'Anna')).toBeVisible();
          if (level !== 'owner')
            await expect(
              page.getByText(`${t.salons.role.staff} · Studio DR`, { exact: true }),
            ).toBeVisible();
          await expect(heading(level === 'owner' ? t.appTitle : t.mySpace.work)).toHaveCount(
            level === 'reception' ? 0 : 1,
          );
          // The owner has the shop as a tab; everybody else looks at it and sells from here.
          await expect(button(t.shop.open)).toHaveCount(level === 'owner' ? 0 : 1);
          await expect(button(`${t.notifications.open} (3)`)).toBeVisible();
          await expect(tab(t.clients.open)).toHaveCount(level === 'specialist' ? 0 : 1);
          await expect(button(t.schedule.open)).toHaveCount(level === 'specialist' ? 1 : 0);
          await expect(button(t.services.open)).toHaveCount(level === 'owner' ? 1 : 0);
          await expect(button(t.navigation.inventory)).toHaveCount(0);
          await expect(button(t.navigation.products)).toHaveCount(0);
          await expect(
            heading(level === 'owner' ? m.clientsAndSales : t.mySpace.clients),
          ).toBeVisible();
          await expect(button(m.orders.title)).toHaveCount(level === 'owner' ? 1 : 0);
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
          ).toBeLessThanOrEqual(width);
          if (level !== 'specialist') {
            await Promise.all([
              page.waitForResponse('**/shop/reservations?status=*'),
              (level === 'owner' ? button(m.orders.title) : tab(m.orders.title)).click(),
            ]);
            await expect(page.getByText(m.orders.emptyOpen)).toBeVisible();
            await Promise.all([
              page.waitForResponse('**/shop/reservations?status=*'),
              ordersTab(page, 'given').click(),
            ]);
            await expect(page.getByText(m.orders.emptyDone)).toBeVisible();
            await button(t.shop.back).click();
          }
          if (level === 'owner') {
            await page.route('**/locations/loc/products', (route) =>
              route.fulfill({ json: { products: [], sold30Days: [] } }),
            );
            await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
            await Promise.all([
              expect(heading(t.products.title)).toBeVisible(),
              expect(page.getByText(t.products.empty, { exact: true })).toBeVisible(),
            ]);
            await tab(t.navigation.more).click();
            await button(t.services.open).click();
            await expect(
              page.getByRole('heading', { name: t.services.open, exact: true }),
            ).toBeVisible();
            await expect(page.getByText(t.navigation.products, { exact: true })).toHaveCount(0);
          }
        });
      }
    });
  }
}

test('reception can hand over or cancel only rows the server allows', async ({ page }) => {
  const t = DICTIONARIES.pl;
  const o = t.businessMenu.orders;
  await installAuditSession(page, 'staff', { frontDesk: true });
  const rows = [
    { id: 'a', name: 'Szampon', canHandOver: true, canCancel: false },
    { id: 'b', name: 'Odżywka', canHandOver: false, canCancel: true },
  ];
  const actions: string[] = [];
  await page.route('**/shop/reservations?status=open', (route) =>
    route.fulfill({
      json: {
        currency: 'PLN',
        openCount: rows.length,
        orders: rows.map((row) => ({
          ...row,
          appointmentId: 'visit',
          clientName: 'Anna',
          staffName: 'Ola',
          visitDate: '2026-12-01',
          visitTime: '12:50',
          status: 'reserved',
          quantity: 1,
          totalGrosze: 2500,
        })),
      },
    }),
  );
  await page.route('**/appointments/visit/reservations/*/*', async (route) => {
    const action = new URL(route.request().url()).pathname.split('/').slice(-2).join('/');
    actions.push(route.request().method() + ' ' + action);
    const index = rows.findIndex((row) => action.startsWith(row.id + '/'));
    if (index >= 0) rows.splice(index, 1);
    await route.fulfill({ json: { reservations: [] } });
  });
  await Promise.all([
    page.waitForResponse('**/v1/organizations/org/locations'),
    page.goto(app.url),
  ]);
  await page.getByRole('tab', { name: o.title, exact: true }).click();
  const handOver = page.getByRole('button', { name: o.confirmHand, exact: true });
  const cancel = page.getByRole('button', { name: o.cancel, exact: true });
  const more = (product: string) =>
    page.getByRole('group', { name: new RegExp(product) }).getByRole('button');
  // Both are from one visit, so they share a card; each opens from its own line.
  await page.getByRole('button', { name: / · Anna$/, expanded: false }).click();
  await page.getByRole('button', { name: /^Szampon · / }).click();
  await expect(cancel).toHaveCount(0);
  await expect(handOver).toHaveCount(1);
  expect(actions).toEqual([]);
  await handOver.click();
  await expect(handOver).toHaveCount(0);
  await more('Odżywka').click();
  await expect(handOver).toHaveCount(0);
  await expect(cancel).toHaveCount(1);
  await cancel.click();
  await expect(page.getByRole('alert')).toHaveText(t.shipping.confirm);
  await cancel.click();
  await expect(page.getByText(o.emptyOpen)).toBeVisible();
  expect(actions).toEqual(['POST a/hand-over', 'POST b/cancel']);
});
