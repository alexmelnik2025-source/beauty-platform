import { expect, test, type Page, type Route } from '@playwright/test';
import { auditBase, installAuditSession, expectAuditTextFits } from './audit-business';

const visit = {
  id: 'reservation',
  appointmentId: 'visit',
  name: 'Pomada',
  quantity: 1,
  totalGrosze: 3500,
  status: 'reserved',
  clientName: 'Anna',
  visitDate: '2027-01-05',
  visitTime: '10:00',
  staffName: 'Kasia',
  canHandOver: true,
  canCancel: true,
};
const pickup = {
  id: '4f0c1d2e-0000-4000-8000-000000000001',
  status: 'accepted',
  name: 'Anna',
  currency: 'PLN',
  totalGrosze: 7000,
  pickupAt: '2027-01-05T23:30:00Z',
  pickupTimezone: 'Europe/Warsaw',
  items: [{ productId: null, name: 'Grzebień', quantity: 2, unitPriceGrosze: 3500 }],
};
const shop = `**${auditBase}/shop`;
const statusPath = `${shop}/orders/${pickup.id}/status`;
const done = (page: Page) => page.getByRole('button', { name: 'Wydane i anulowane' });
const open = (page: Page) => page.getByRole('button', { name: /Do wydania/ });
const reservations = (orders: object[]) => ({
  json: { currency: 'PLN', openCount: orders.length, orders },
});

async function setup(page: Page, orders: object[] = []) {
  await installAuditSession(page, 'owner');
  await page.route(`${shop}/orders`, (route) => route.fulfill({ json: { orders } }));
  await page.route(`${shop}/reservations?*`, (route) => route.fulfill(reservations([])));
}

test('a late response for 300 open reservations cannot replace history', async ({ page }) => {
  await setup(page);
  const pending = new Promise<Route>(
    (resolve) => void page.route(`${shop}/reservations?status=open`, (route) => resolve(route)),
  );
  await page.route(`${shop}/reservations?status=done`, (route) =>
    route.fulfill(reservations([{ ...visit, status: 'handed', name: 'Szampon' }])),
  );
  await page.goto('/pl/app/shop/orders');
  const request = await pending;
  await done(page).click();
  const rows = page.getByTestId('shop-order');
  await expect(rows).toContainText('Szampon');
  await request.fulfill(
    reservations(Array.from({ length: 300 }, (_, i) => ({ ...visit, id: String(i) }))),
  );
  await request
    .request()
    .response()
    .then((response) => response?.finished());
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Szampon');
});

test('pickup cancelled elsewhere leaves the open list after a refused handover', async ({
  page,
}) => {
  const order = { ...pickup };
  await setup(page, [order]);
  await page.route(statusPath, (route) => {
    order.status = 'cancelled';
    return route.fulfill({ status: 409, json: { error: { code: 'CONFLICT' } } });
  });
  await page.goto('/pl/app/shop/orders');
  const row = page.getByTestId('shipping-order');
  await expect(row).toContainText('00:30');
  await row.getByRole('button', { name: 'Gotówka', exact: true }).click();
  await row.getByRole('button', { name: 'Gotowe, wydano' }).click();
  await expect(row).toHaveCount(0);
  await expect(page.locator('.field-error').filter({ visible: true })).toHaveCount(1);
  await done(page).click();
  await expect(row.locator('.status-pill')).toHaveText(/Anulowan/);
});

test('a pending handover stays locked across filter changes', async ({ page }) => {
  await setup(page, [pickup]);
  const pending = new Promise<Route>(
    (resolve) => void page.route(statusPath, (route) => resolve(route)),
  );
  await page.goto('/pl/app/shop/orders');
  const hand = page.getByRole('button', { name: 'Gotowe, wydano' });
  await page.getByRole('button', { name: 'Gotówka', exact: true }).click();
  await hand.click();
  const request = await pending;
  await done(page).click();
  await expect(hand).toHaveCount(0);
  await open(page).click();
  await expect(hand).toBeDisabled();
  await request.fulfill({ json: { ...pickup, status: 'delivered' } });
  await expect(hand).toHaveCount(0);
});

test('long shipping address fits 320 px at 200% text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await setup(page, [
    { ...pickup, pickupAt: null, street: 'A'.repeat(120), city: 'Warszawa', postalCode: '00-001' },
  ]);
  await page.goto('/pl/app/shop/orders');
  const row = page.getByTestId('shipping-order');
  await expect(row).toContainText('Warszawa');
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await expectAuditTextFits(row);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('staff without shop permission never request shipping details', async ({ page }) => {
  await installAuditSession(page, 'staff', { manageShop: false, frontDesk: true });
  let requests = 0;
  await page.route(`${shop}/orders`, (route) => {
    requests++;
    return route.fulfill({ json: { orders: [pickup] } });
  });
  await page.route(`${shop}/reservations?*`, (route) => route.fulfill(reservations([visit])));
  await page.goto('/pl/app/shop/orders');
  await expect(page.getByTestId('shop-order')).toContainText('Pomada');
  expect(requests).toBe(0);
  await expect(page.getByTestId('shipping-order')).toHaveCount(0);
});

test('a conflict refresh cannot undo another handover completed in parallel', async ({ page }) => {
  const second = { ...pickup, id: 'second', name: 'Ewa' };
  await setup(page, [pickup, second]);
  await page.goto('/pl/app/shop/orders');
  const rows = page.getByTestId('shipping-order');
  await expect(rows).toHaveCount(2);
  const refresh = new Promise<Route>(
    (resolve) => void page.route(`${shop}/orders`, (route) => resolve(route)),
  );
  const other = new Promise<Route>(
    (resolve) => void page.route(`${shop}/orders/second/status`, (route) => resolve(route)),
  );
  await page.route(statusPath, (route) =>
    route.fulfill({ status: 409, json: { error: { code: 'CONFLICT' } } }),
  );
  const hand = page.getByRole('button', { name: 'Gotowe, wydano' });
  for (const row of await rows.all())
    await row.getByRole('button', { name: 'Gotówka', exact: true }).click();
  await hand.last().click();
  const request = await other;
  await hand.first().click();
  const reload = await refresh;
  await request.fulfill({ json: { ...second, status: 'delivered' } });
  await expect(rows).toHaveCount(1);
  await reload.fulfill({ json: { orders: [{ ...pickup, status: 'cancelled' }, second] } });
  await expect(rows).toHaveCount(0);
  await done(page).click();
  await expect(rows.filter({ hasText: 'Ewa' }).locator('.status-pill')).toHaveText('Wydano');
});
