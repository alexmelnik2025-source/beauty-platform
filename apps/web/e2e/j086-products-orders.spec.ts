import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { freshAddress } from './addresses';
import {
  bookOnline,
  createSalon,
  emailCode,
  fillSalon,
  json,
  signInCabinet,
  tabTo,
  TOP_PRICE,
  walkScreens,
  warsawDay,
  type WebSalon,
} from './web-salon';

/** J086: products, stock, deliveries and orders with the longest names and the highest prices. */
let salon: WebSalon;
const LONG = 'Balm' + 'x'.repeat(76);
const CLIENT = 'O'.repeat(100);
test.beforeAll(async ({ request }) => {
  salon = await createSalon(request);
  const data = await fillSalon(salon);
  await salon.patch(salon.base, {
    version: 1,
    shopFulfillment: ['pickup_at_salon', 'shipping'],
    shippingPriceGrosze: 1250,
    shippingNote: 'n'.repeat(250),
  });
  const product = (name: string, priceGrosze: number, extra = {}) =>
    salon.post(`${salon.base}/products`, { name, priceGrosze, inSalonShop: true, ...extra });
  const balm = await product(LONG, TOP_PRICE, {
    stockQuantity: 100_000,
    lowStockAt: 100_000,
    purchasePriceGrosze: TOP_PRICE,
    supplier: 's'.repeat(80),
    barcode: '5901234123457',
  });
  await product('Sold out wax', 0, { stockQuantity: 0, lowStockAt: 3 });
  await product('Uncounted comb', 1_500);

  // One order by courier and one product put aside for a visit.
  const email = `j086-${randomUUID()}@example.com`;
  const shop = `/v1/public/locations/${salon.slug}/shop/orders`;
  await expect(
    await request.post(shop + '/code', { headers: freshAddress(), data: { email } }),
  ).toBeOK();
  await json(
    await request.post(shop, {
      headers: { ...freshAddress(), 'Idempotency-Key': randomUUID() },
      data: {
        email,
        code: await emailCode(email, /Kod potwierdzenia zamówienia/),
        name: CLIENT,
        phone: '+48600100500',
        street: 'x'.repeat(200),
        postalCode: '00-001',
        city: 'y'.repeat(100),
        country: 'PL',
        items: [{ productId: balm.id, quantity: 1 }],
      },
    }),
  );
  const { manageToken } = await bookOnline(request, salon, {
    serviceId: data.cut.id,
    staffId: data.long.id,
    start: warsawDay(2) + 'T10:00:00Z',
    email,
  });
  await json(
    await request.post(`/v1/public/appointments/${manageToken}/products`, {
      headers: freshAddress(),
      data: { productId: balm.id, quantity: 1 },
    }),
  );
});

test('J086: products, delivery, stocktake, orders and settings fit in four languages', async ({
  browser,
}) => {
  test.setTimeout(480_000);
  const page = await signInCabinet(browser, salon);
  const path = '/app/shop';
  const row = new RegExp(LONG);
  const broken = await walkScreens(page, [
    { name: 'j086 list', path, press: (t) => [t.shop.helpOpen], see: () => LONG },
    { name: 'j086 row', path, press: () => [row], see: (t) => t.shop.inSalonShop },
    {
      name: 'j086 history',
      path,
      press: (t) => [row, new RegExp(t.products.historyFor.split(' — ')[0]!)],
      see: () => LONG,
    },
    { name: 'j086 add', path, press: (t) => [t.shop.addOpen], see: (t) => t.shop.addOpen },
    {
      name: 'j086 delivery',
      path,
      press: (t) => [t.shop.helpOpen, t.products.delivery],
      see: (t) => t.products.deliveryHint,
    },
    {
      name: 'j086 stocktake',
      path,
      press: (t) => [t.products.stocktake],
      see: (t) => t.products.stocktakeHint,
    },
    { name: 'j086 orders', path: '/app/shop/orders', see: () => CLIENT },
    {
      name: 'j086 done orders',
      path: '/app/shop/orders',
      press: (t) => [t.shopOrders.tabDone],
      see: (t) => t.shopOrders.emptyDone,
    },
    { name: 'j086 settings', path: '/app/shop/settings', see: (t) => t.shopIntegrations.title },
  ]);
  expect(broken).toEqual([]);
});

test('J086: an order is accepted with the keyboard and stays in the list', async ({ browser }) => {
  const page = await signInCabinet(browser, salon);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/pl/app/shop/orders');
  await expect(page.getByText(CLIENT)).toBeVisible();
  await tabTo(page, page.getByRole('button', { name: 'Przyjmij', exact: true }), 80);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Przyjęte').first()).toBeVisible();
  await page.reload();
  await expect(page.getByText('Przyjęte').first()).toBeVisible();
});
