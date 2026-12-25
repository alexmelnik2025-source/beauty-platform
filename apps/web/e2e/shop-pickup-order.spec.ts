import { expect, test } from '@playwright/test';
import { auditBase, installAuditSession } from './audit-business';

test('a pickup order is accepted and handed over at the salon, never sent', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const order = {
    id: '4f0c1d2e-0000-4000-8000-000000000001',
    status: 'new',
    name: 'Anna',
    currency: 'PLN',
    totalGrosze: 7000,
    paymentMethod: 'at_salon',
    pickupAt: '2027-01-05T10:00:00.000Z',
    items: [{ productId: null, name: 'Grzebień', quantity: 2, unitPriceGrosze: 3500 }],
  };
  const statuses: string[] = [];
  await page.route(`**${auditBase}/shop/reservations?*`, (route) =>
    route.fulfill({ json: { currency: 'PLN', openCount: 0, orders: [] } }),
  );
  await page.route(`**${auditBase}/shop/orders`, (route) =>
    route.fulfill({ json: { orders: [order] } }),
  );
  await page.route(`**${auditBase}/shop/orders/${order.id}/status`, (route) => {
    order.status = route.request().postDataJSON().status;
    statuses.push(order.status);
    return route.fulfill({ json: order });
  });

  await page.goto('/pl/app/shop/orders');
  const row = page.getByTestId('shipping-order');
  await row.getByRole('button', { name: 'Przyjmij' }).click();
  await expect(row).toContainText('Przyjęte');
  await expect(row.getByRole('button', { name: 'Wyślij' })).toHaveCount(0);
  await row.getByRole('button', { name: 'Wydano' }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole('button', { name: 'Wydane i anulowane' }).click();
  await expect(row).toContainText('Grzebień × 2');
  await expect(row.getByRole('button')).toHaveCount(0);
  expect(statuses).toEqual(['accepted', 'delivered']);
});
