import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { pickupDesk, pickupWords } from '../../mobile-business/src/pickupWords';
import { orderWords } from '../../mobile-client/src/screens/orderWords';
import { DICTIONARIES as WEB, LOCALES } from '../lib/i18n/locales';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';

const pickup = {
  id: '4f0c1d2e-0000-4000-8000-000000000001',
  status: 'new',
  name: 'Anna',
  email: 'anna@example.com',
  currency: 'PLN',
  totalGrosze: 7000,
  paymentMethod: 'at_salon',
  pickupAt: '2027-01-05T10:00:00.000Z',
  pickupTimezone: 'Europe/Warsaw',
  items: [{ productId: null, name: 'Grzebień', quantity: 2, unitPriceGrosze: 3500 }],
};
const courier = {
  ...pickup,
  id: '5a0c1d2e-0000-4000-8000-000000000002',
  name: 'Ewa',
  paymentMethod: 'cod',
  pickupAt: undefined,
  pickupTimezone: undefined,
  street: 'Polna 2',
  postalCode: '00-001',
  city: 'Warszawa',
};

async function openOrders(page: Page, orders: object[], locale = 'pl', visits: object[] = []) {
  await installAuditSession(page, 'owner');
  await page.route(`**${auditBase}/shop/reservations?*`, (route) =>
    route.fulfill({ json: { currency: 'PLN', openCount: visits.length, orders: visits } }),
  );
  await page.route(`**${auditBase}/shop/orders`, (route) => route.fulfill({ json: { orders } }));
  await page.clock.setFixedTime('2027-01-04T09:00:00.000Z');
  await page.goto(`/${locale}/app/shop/orders`);
}

test('a pickup order is accepted and handed over at the salon, never sent', async ({ page }) => {
  const order = { ...pickup };
  const statuses: string[] = [];
  await openOrders(page, [order]);
  await page.route(`**${auditBase}/shop/orders/${order.id}/status`, (route) => {
    order.status = route.request().postDataJSON().status;
    if (order.status === 'delivered')
      expect(route.request().postDataJSON().pickupPaymentMethod).toBe('cash');
    statuses.push(order.status);
    return route.fulfill({ json: order });
  });

  const row = page.getByTestId('shipping-order');
  await expect(row).toContainText('Anna · Odbiór');
  await expect(row).toContainText('Odbiór: jutro, 11:00 (±15 min)');
  await expect(row).toContainText('#4F0C1D2E · anna@example.com');
  await expect(row).toContainText('Płatność w salonie');
  await expect(row).not.toContainText('Wysyłka');
  await row.getByRole('button', { name: 'Gotowe do odbioru' }).click();
  await expect(row.locator('.status-pill')).toHaveText('Gotowe do odbioru');
  await expect(row.getByRole('button', { name: 'Wyślij' })).toHaveCount(0);
  await row.getByRole('button', { name: 'Anuluj zamówienie' }).click();
  await expect(row).toContainText('Anulować to zamówienie?');
  await row.getByRole('button', { name: 'Wróć' }).click();
  await expect(row.getByRole('button', { name: 'Gotowe, wydano' })).toBeDisabled();
  await row.getByRole('button', { name: 'Gotówka', exact: true }).click();
  await row.getByRole('button', { name: 'Gotowe, wydano' }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole('button', { name: 'Wydane i anulowane' }).click();
  await expect(row).toContainText('Grzebień × 2');
  await expect(row.locator('.status-pill')).toHaveText('Wydano');
  await expect(row).not.toContainText('±15 min');
  await expect(row.getByRole('button')).toHaveCount(0);
  expect(statuses).toEqual(['accepted', 'delivered']);
});

test('a courier order keeps its shipping words', async ({ page }) => {
  await openOrders(page, [
    courier,
    { ...courier, id: 'c-accepted', status: 'accepted' },
    { ...courier, id: 'c-delivered', status: 'delivered' },
  ]);
  const rows = page.getByTestId('shipping-order');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveText(
    /^Ewa · WysyłkaGrzebień × 2Polna 2 00-001 Warszawa70,00.złNowePrzyjmijAnuluj$/,
  );
  await expect(rows.last()).toHaveText(/PrzyjęteWyślijAnuluj$/);
  await page.getByRole('button', { name: 'Wydane i anulowane' }).click();
  await expect(rows.locator('.status-pill')).toHaveText('Dostarczone');
});

test('the web panel and status page use the words of the apps', () => {
  for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
    const app = DICTIONARIES[locale].businessMenu.orders;
    expect(WEB[locale].shopOrders.atSalon).toEqual({
      label: pickupWords[locale].label,
      when: app.pickup,
      ready: pickupDesk[locale].ready,
      handOver: app.confirmHand,
      cancel: app.cancel,
      payment: pickupWords[locale].payment,
    });
  }
  for (const locale of LOCALES) {
    const { ready, collected } = WEB[locale].delivery;
    expect({ ready, collected }).toEqual({
      ready: orderWords[locale].ready,
      collected: orderWords[locale].collected,
    });
  }
});

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  test(`shop orders fit 320 px and 200% text (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    const long = { ...pickup, name: 'Aleksandra Wiśniewska', status: 'accepted' };
    const aside = {
      id: 'aside',
      appointmentId: 'visit',
      name: 'Pomada Reuzel różowa',
      quantity: 2,
      totalGrosze: 11800,
      status: 'reserved',
      clientName: long.name,
      clientPhone: '+48600100200',
      visitDate: '2027-01-05',
      visitTime: '10:00',
      staffName: 'Kasia',
      afterVisitPickup: true,
      canHandOver: false,
      canCancel: true,
    };
    const parcel = { ...courier, id: '7c0c1d2e', name: long.name };
    const sent = { ...parcel, id: '8d0c1d2e', status: 'shipped', carrier: 'inpost' };
    await openOrders(
      page,
      [
        long,
        { ...long, id: '6b0c1d2e', status: 'new' },
        parcel,
        { ...sent, trackingNumber: '520000012345678901234567' },
      ],
      locale,
      [aside, { ...aside, id: 'came', canHandOver: true }],
    );
    const rows = page.locator('.order-row');
    await expect(rows).toHaveCount(6);
    for (const size of ['100%', '200%']) {
      await page.evaluate((value) => {
        document.documentElement.style.fontSize = value;
      }, size);
      for (const row of await rows.all()) {
        await expectAuditTextFits(row);
        // The text has the whole line, not a column squeezed by the price and the status.
        const { text, all, inner } = await row.evaluate((element) => ({
          text: element.querySelector('.order-row__main')!.clientWidth,
          all: element.clientWidth,
          inner: element.scrollWidth,
        }));
        expect(text).toBeGreaterThan(all * 0.8);
        expect(inner).toBeLessThanOrEqual(all);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    }
  });
}

test('the client status page never calls a pickup delivered', async ({ page }) => {
  const order = { ...pickup, status: 'accepted' };
  await page.route('**/v1/public/shop/orders/ticket', (route) => route.fulfill({ json: order }));
  await page.goto('/pl/order/ticket');
  await expect(page.getByRole('heading', { name: 'Odbiór w salonie' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Gotowe do odbioru' })).toBeVisible();
  order.status = 'delivered';
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Odebrane' })).toBeVisible();
  await expect(page.locator('main')).not.toContainText(/dostaw|Dostarczone/);

  await page.unroute('**/v1/public/shop/orders/ticket');
  await page.route('**/v1/public/shop/orders/ticket', (route) =>
    route.fulfill({ json: { ...courier, status: 'delivered' } }),
  );
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Zamówienia z dostawą' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Dostarczone' })).toBeVisible();
});

test('My shop offers only what the server accepts', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const product = {
    id: 'closed',
    name: 'Pomada',
    priceGrosze: 4500,
    active: true,
    stockQuantity: 3,
    lowStockAt: null,
    effectiveLowStockAt: null,
    lowStock: false,
    purchasePriceGrosze: null,
    supplier: null,
    barcode: null,
    catalogProductId: 'card-closed',
    inSalonShop: true,
    inMarketplace: false,
    canPublishToMarket: false,
  };
  const products = [
    product,
    // Already in the Market: it can still be taken off.
    { ...product, id: 'listed', catalogProductId: 'card-listed', inMarketplace: true },
    { ...product, id: 'open', catalogProductId: 'card-open', canPublishToMarket: true },
  ];
  await page.route(`**${auditBase}/products`, (route) =>
    route.fulfill({ json: { products, sold30Days: [], reserved: [] } }),
  );
  await page.route(`**${auditBase}/shop/catalog/card-*`, (route) => {
    const id = route.request().url().split('/').pop()!;
    return route.fulfill({
      json: {
        id,
        name: 'Pomada',
        brand: null,
        ean: null,
        category: 'styling',
        photoId: null,
        sellers: 2,
        editable: false,
        // Only a salon that offers a shared card may add its first photo.
        offeredHere: id === 'card-open' ? 'open' : null,
      },
    });
  });
  await page.goto('/pl/app/shop');
  const row = async (id: string) => {
    const found = page.getByTestId(`shop-product-${id}`);
    await found.locator('.shop-row').click();
    await expect(found).toContainText('Karta');
    return found;
  };
  const market = { name: WEB.pl.shop.inMarketplace };
  const photo = { name: WEB.pl.shop.photoAdd };
  const closed = await row('closed');
  await expect(closed.getByRole('checkbox', market)).toHaveCount(0);
  await expect(closed.getByText(photo.name)).toHaveCount(0);
  await expect((await row('listed')).getByRole('checkbox', market)).toBeEnabled();
  const open = await row('open');
  await expect(open.getByRole('checkbox', market)).toBeEnabled();
  await expect(open.getByText(photo.name)).toBeVisible();
});
