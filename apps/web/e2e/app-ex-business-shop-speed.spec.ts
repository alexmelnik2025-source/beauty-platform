import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

const preview = useAuditPreview();
test('fresh shop and orders survive a round trip, handover changes only its row', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const reads = { products: 0, reservations: 0, shipping: 0 };
  const base = '**' + auditBase;
  const order = {
    id: 'one',
    appointmentId: 'visit',
    name: 'Maska',
    quantity: 1,
    totalGrosze: 1000,
    status: 'reserved',
    canHandOver: true,
  };
  await page.route(base + '/products', (r) => {
    reads.products++;
    return r.fulfill({
      json: { products: [], sold30Days: [], reserved: [{ quantity: 2, productId: 'one' }] },
    });
  });
  await page.route(base + '/shop/orders', (r) => {
    reads.shipping++;
    return r.fulfill({ json: { orders: [] } });
  });
  await page.route(base + '/shop/reservations?status=open', (r) => {
    reads.reservations++;
    return r.fulfill({
      json: {
        currency: 'PLN',
        openCount: 2,
        orders: [order, { ...order, id: 'two', name: 'Krem' }],
      },
    });
  });
  await page.route(base + '/appointments/visit/reservations/one/hand-over', (r) =>
    r.fulfill({ json: { reservations: [{ ...order, status: 'handed' }] } }),
  );
  await page.goto(preview());
  await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
  const o = pl.businessMenu.orders;
  const open = page.getByRole('button', { name: 'Wydaj · 2', exact: true });
  await open.click();
  await expect(page.getByText('Maska', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: pl.shop.back, exact: true }).click();
  await open.click();
  await expect(page.getByText('Krem', { exact: true })).toBeVisible();
  expect(reads).toEqual({ products: 1, reservations: 1, shipping: 1 });
  // Both orders are from one visit: one card, and each order opens from its own line.
  await page.getByRole('button', { name: /^Zamówienia: 2/ }).click();
  await page.getByRole('button', { name: /^Maska · / }).click();
  await page.getByRole('button', { name: o.confirmHand, exact: true }).click();
  await expect(page.getByText('Maska', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Krem', { exact: true })).toBeVisible();
  expect(reads.reservations).toBe(1);
});
