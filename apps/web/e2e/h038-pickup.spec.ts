import { randomUUID } from 'node:crypto';
import { expect, test, type APIResponse } from '@playwright/test';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { waitForEmail } from './mailpit';

test.use({ extraHTTPHeaders: freshAddress() });

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test('salon pickup counts only handed-over goods and releases cancelled stock', async ({
  page: client,
  request,
  browser,
}) => {
  const salon = await createRoleSalon(request);
  const owner = await salon.login('owner');
  const headers = { Authorization: 'Bearer ' + owner.accessToken };
  const [location] = await json<{ id: string; slug: string; version: number }[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + location!.id;
  await expect(
    await request.patch(base, {
      headers,
      data: {
        version: location!.version,
        onlineBookingEnabled: true,
        bookingTerms: 'Regulamin rezerwacji studia H038.',
        privacyPolicy: 'Administratorem danych jest studio H038.',
        shopFulfillment: ['pickup_at_salon'],
      },
    }),
  ).toBeOK();
  const { id: productId } = await json<{ id: string }>(
    await request.post(base + '/products', {
      headers,
      data: {
        name: 'Wosk H038',
        priceGrosze: 5735,
        stockQuantity: 3,
        inSalonShop: true,
      },
    }),
  );
  const storefront = '/v1/public/locations/' + location!.slug;
  const shop = storefront + '/shop';
  const { days } = await json<{ days: { slots: { pickupAt: string }[] }[] }>(
    await request.get(shop + '/pickups'),
  );
  const slots = days.flatMap((day) => day.slots);
  expect(slots.length).toBeGreaterThan(1);

  const desk = await browser.newPage({ extraHTTPHeaders: freshAddress() });
  await expect(
    await desk.request.post('/v1/auth/refresh', {
      headers: { cookie: 'bp_refresh=' + owner.refreshToken },
      data: {},
    }),
  ).toBeOK();

  async function order(pickupAt: string, quantity: number) {
    const email = 'h038-' + randomUUID() + '@example.com';
    await expect(
      await client.request.post(shop + '/orders/code', { data: { email, locale: 'pl' } }),
    ).toBeOK();
    const mail = await waitForEmail(email, /Kod potwierdzenia zamówienia/);
    const code = /\b\d{6}\b/.exec(mail.text)![0];
    const ticket = await json<{ id: string; statusToken: string }>(
      await client.request.post(shop + '/pickups', {
        headers: { accept: 'application/vnd.beauty.ticket+json' },
        data: { email, code, pickupAt, items: [{ productId, quantity }] },
      }),
    );
    await client.goto('/pl/order/' + ticket.statusToken);
    await expect(client.getByRole('heading', { name: 'Przygotowujemy' })).toBeVisible();
    await desk.goto('/pl/app/shop/orders');
    const row = desk.getByTestId('shipping-order').filter({ hasText: email });
    await expect(row).toContainText('#' + ticket.id.slice(0, 8).toUpperCase());
    await expect(row).toContainText('Wosk H038 × ' + quantity);
    return row;
  }

  async function expectStockAndReport(stockQuantity: number, held: number, totalGrosze: number) {
    const inventory = await json<unknown>(await request.get(base + '/products', { headers }));
    expect(inventory).toMatchObject({
      products: [{ id: productId, stockQuantity }],
      reserved: held ? [{ productId, quantity: held }] : [],
    });
    const catalog = await json<unknown>(await client.request.get(storefront + '/products'));
    expect(catalog).toMatchObject({
      products: [{ id: productId, available: stockQuantity > held }],
    });
    const report = await json<unknown>(
      await request.get(base + '/reports/day-summary', { headers, params: { date: salon.today } }),
    );
    expect(report).toMatchObject({ totalGrosze, unassignedProductsGrosze: totalGrosze });
  }

  // Later slots stay bookable if checkout crosses a scheduling cutoff.
  const first = await order(slots.at(-2)!.pickupAt, 2);
  await first.getByRole('button', { name: 'Gotowe do odbioru' }).click();
  await expect(first.locator('.status-pill')).toHaveText('Gotowe do odbioru');
  await client.reload();
  await expect(client.getByRole('heading', { name: 'Gotowe do odbioru' })).toBeVisible();
  await expectStockAndReport(3, 2, 0);
  await first.getByRole('button', { name: 'Gotówka', exact: true }).click();
  await first.getByRole('button', { name: 'Gotowe, wydano' }).click();
  await expect(first).toHaveCount(0);
  await client.reload();
  await expect(client.getByRole('heading', { name: 'Odebrane' })).toBeVisible();
  await expectStockAndReport(1, 0, 11470);

  const second = await order(slots.at(-1)!.pickupAt, 1);
  await expectStockAndReport(1, 1, 11470);
  const cancel = second.getByRole('button', { name: 'Anuluj zamówienie' });
  await cancel.click();
  await expect(second).toContainText('Anulować to zamówienie?');
  await cancel.click();
  await expect(second).toHaveCount(0);
  await client.reload();
  await expect(client.getByRole('heading', { name: 'Anulowane' })).toBeVisible();
  await expectStockAndReport(1, 0, 11470);
  await desk.close();
});
