import type { AppointmentDetail, Location, Product, Service, Staff } from '@beauty/api-client';
import { expect, test, type APIResponse } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { addDays } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test.use({ extraHTTPHeaders: freshAddress(), viewport: { width: 320, height: 900 } });

test('H059: the owner reconciles a full day worked by the manager', async ({ request, page }) => {
  const salon = await createRoleSalon(request);
  const owner = await salon.login('owner');
  const headers = { Authorization: 'Bearer ' + owner.accessToken };
  const manager = { Authorization: 'Bearer ' + (await salon.login('manager')).accessToken };
  const [location] = await json<Location[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + location!.id;
  const date = salon.today;
  const [barber] = await json<Staff[]>(await request.get(base + '/staff', { headers }));
  const trim = await json<Service>(
    await request.post(base + '/services', {
      headers,
      data: { name: 'Broda', durationMinutes: 20, priceGrosze: 5017 },
    }),
  );
  const second = await json<Staff>(
    await request.post(base + '/staff', {
      headers,
      data: { displayName: 'Maria', serviceIds: [trim.id] },
    }),
  );
  const wax = await json<Product>(
    await request.post(base + '/products', {
      headers,
      data: { name: 'Wosk H059', priceGrosze: 1253, stockQuantity: 6 },
    }),
  );

  // Prepare six attended visits and one booking. The API accepts walk-ins only in the
  // past and bookings only in the future. Align their dates even on early morning runs.
  const methods = ['cash', 'card', 'blik', 'transfer', 'card', 'cash'];
  const visits: AppointmentDetail[] = [];
  for (let i = 0; i <= methods.length; i++) {
    const person = i % 2 ? second : barber!;
    const attended = i < methods.length;
    visits.push(
      await json<AppointmentDetail>(
        await request.post(base + '/appointments', {
          headers,
          data: {
            staffId: person.id,
            serviceId: person.serviceIds[0],
            start: addDays(date, attended ? -1 : 2) + 'T' + (10 + i) + ':00:00Z',
            alreadyHappened: attended,
            allowOutsideHours: true,
            customer: { name: 'Jan H' + i, phone: '+4850060059' + i },
          },
        }),
      ),
    );
  }
  const order = randomUUID();
  execFileSync('psql', [
    (process.env.DATABASE_URL ?? '').replace(/\?.*$/, ''),
    '-X',
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `
    UPDATE appointment SET start_at=start_at+delta, end_at=end_at+delta, blocked_until=blocked_until+delta
    FROM (VALUES ${visits.map((v, i) => `('${v.id}'::uuid, interval '${i < methods.length ? 1 : -2} days')`).join(',')}) AS fixture(visit,delta)
    WHERE id=fixture.visit AND location_id='${location!.id}';
    INSERT INTO shop_order (id, location_id, token_hash, status, pickup_at, name, email, locale, currency, shipping_grosze, total_grosze)
    VALUES ('${order}', '${location!.id}', '${order}', 'accepted', now(), 'Jan H059', 'jan-h059@example.com', 'pl', 'PLN', 0, 2506);
    INSERT INTO shop_order_item (id, order_id, product_id, name, unit_price_grosze, quantity)
    VALUES ('${randomUUID()}', '${order}', '${wax.id}', 'Wosk H059', 1253, 2);`,
  ]);

  const outsider = await createRoleSalon(request);
  const foreignMovement = await request.post(base + '/reports/till-movements', {
    headers: { Authorization: 'Bearer ' + outsider.ownerAccessToken },
    data: { date, kind: 'in', amountGrosze: 1, note: 'Reszta' },
  });
  expect(foreignMovement.status()).toBe(404);

  const post = (path: string, data: object) =>
    request.post(base + path, {
      headers: { ...manager, 'Idempotency-Key': randomUUID() },
      data,
    });
  await expect(
    await post('/reports/till-movements', { date, kind: 'in', amountGrosze: 5000, note: 'Reszta' }),
  ).toBeOK();
  for (const [i, paymentMethod] of methods.entries()) {
    const visit = visits[i]!;
    visits[i] = await json<AppointmentDetail>(
      await post('/appointments/' + visit.id + '/payment', {
        version: visit.version,
        paid: true,
        method: paymentMethod,
      }),
    );
  }
  // Two of the six units are reserved for pickup.
  await expect(
    await post('/counter-sales', {
      paymentMethod: 'cash',
      items: [{ productId: wax.id, available: 4, unitPriceGrosze: 1253, quantity: 1 }],
    }),
  ).toBeOK();

  await expect(
    await page.request.post('/v1/auth/refresh', {
      headers: { cookie: 'bp_refresh=' + owner.refreshToken },
      data: {},
    }),
  ).toBeOK();
  await page.goto('/pl/app/shop/orders');
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  const pickup = page.getByTestId('shipping-order').filter({ hasText: 'Jan H059' });
  await pickup.getByRole('button', { name: 'Gotowe, wydano' }).click();
  await expect(pickup).toHaveCount(0);

  const cancelled = visits[methods.length]!;
  await expect(
    await post('/appointments/' + cancelled.id + '/cancel', {
      version: cancelled.version,
      reason: 'Zmiana planów',
    }),
  ).toBeOK();
  const tipped = visits[0]!;
  await expect(
    await request.put(base + '/appointments/' + tipped.id + '/tip', {
      headers: manager,
      data: { version: tipped.version, tipGrosze: 321 },
    }),
  ).toBeOK();

  // Services 3 × (80 + 50.17), counter 12.53, pickup 25.06. Tips stay separate.
  await page.goto('/pl/app/calendar?date=' + date);
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  await expect(page.getByTestId('till')).toContainText(/Kasa dnia: 428,10\s*zł/);
  await page.getByRole('button', { name: 'Podsumowanie dnia' }).click();
  await expect(page.getByTestId('day-summary-total')).toHaveText(/428,10\s*zł/);
  await page.keyboard.press('Escape');
  await page.getByTestId('till-close').click();
  const form = page.getByTestId('till-close-form');
  // Float 50 + two cash visits 130.17 + counter 12.53.
  await form.getByLabel(/Gotówka w kasie/).fill('192,70');
  await form.getByRole('button', { name: 'Zapisz' }).click();
  await expect(page.getByTestId('till-diff')).toHaveText('zgadza się');

  const report = await json<unknown>(
    await request.get(base + '/reports', { headers, params: { from: date, to: date } }),
  );
  expect(report).toMatchObject({
    totals: { completed: 6, paid: 6, cancelledBySalon: 1, revenueGrosze: 39051 },
    products: { totalGrosze: 3759 },
    tips: { totalGrosze: 321 },
    tillCloses: {
      days: [
        {
          date,
          cashInGrosze: 5000,
          nonCashGrosze: 28540,
          countedCashGrosze: 19270,
          expectedCashGrosze: 19270,
          differenceGrosze: 0,
        },
      ],
    },
  });
  await page.goto('/pl/app/reports');
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  const daily = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === base + '/reports' &&
      url.searchParams.get('from') === date &&
      url.searchParams.get('to') === date
    );
  });
  await page.getByRole('button', { name: 'Dziś', exact: true }).click();
  expect((await daily).ok()).toBe(true);
  await expect(page.getByTestId('report-turnover')).toHaveText(/428,10\s*zł/);
  await expect(page.getByTestId('report-products').getByRole('heading')).toContainText(
    /37,59\s*zł/,
  );
  await expect(page.getByTestId('report-tips').getByRole('heading')).toContainText(/3,21\s*zł/);
  await expect(page.getByTestId('report-till-total')).toContainText(/Różnica razem: 0,00\s*zł/);
});
