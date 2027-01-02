import type { Location, Member, Product, Staff } from '@beauty/api-client';
import { expect, test, type APIResponse } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { addDays } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { setPaymentsOnVisitDay } from './till-fixture';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test.use({ extraHTTPHeaders: freshAddress() });
test('settle a visit with stock and a tip, reconcile the drawer and show a specialist only their visits', async ({
  page,
  request,
}) => {
  const salon = await createRoleSalon(request);
  const owner = await salon.login('owner');
  const headers = { Authorization: 'Bearer ' + owner.accessToken };
  const [location] = await json<Location[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + location!.id;
  const staff = await json<Staff[]>(await request.get(base + '/staff', { headers }));
  const day = addDays(salon.today, -1);
  for (const person of staff.filter((s) => s.displayName.startsWith('EJ '))) {
    const mine = person.displayName === 'EJ Staff';
    await expect(
      await request.post(base + '/appointments', {
        headers,
        data: {
          staffId: person.id,
          serviceId: person.serviceIds[0],
          start: day + 'T10:00:00Z',
          alreadyHappened: true,
          allowOutsideHours: true,
          customer: {
            name: mine ? 'Jan JX' : 'Ewa JX',
            phone: mine ? '+48500600951' : '+48500600952',
          },
          ...(mine ? {} : { paid: true, paymentMethod: 'cash' }),
        },
      }),
    ).toBeOK();
  }
  const product = await json<Product>(
    await request.post(base + '/products', {
      headers,
      data: { name: 'Wosk JX', priceGrosze: 1501, stockQuantity: 2 },
    }),
  );
  const members = await json<Member[]>(await request.get(salon.base + '/members', { headers }));
  const employee = members.find((m) => m.role === 'staff')!;
  await expect(
    await request.put(salon.base + '/members/' + employee.membershipId + '/permissions', {
      headers,
      data: {
        version: employee.version,
        staffCategoryId: null,
        overrides: { viewOwnEarnings: true },
      },
    }),
  ).toBeOK();

  async function calendar(refreshToken: string, width: number) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      await page.request.post('/v1/auth/refresh', {
        headers: { cookie: 'bp_refresh=' + refreshToken },
        data: {},
      }),
    ).toBeOK();
    await page.goto('/pl/app/calendar?date=' + day);
  }
  await calendar(owner.refreshToken, 1280);
  await page.getByRole('button', { name: /Jan JX/ }).click({ button: 'right' });
  await page.getByRole('button', { name: 'Rozlicz wizytę' }).click();
  const dialog = page.getByRole('dialog');
  const sold = dialog.getByTestId('visit-products');
  await sold.getByRole('combobox').selectOption(product.id);
  await sold.getByRole('button', { name: '+ Dodaj' }).click();
  await expect(sold.getByRole('listitem')).toContainText('Wosk JX');
  await dialog.getByLabel(/Napiwek/).fill('3,21');
  await dialog.getByRole('button', { name: 'Zapisz napiwek' }).click();
  await expect(dialog.getByRole('button', { name: 'Zapisz napiwek' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Gotówka' }).click();
  await dialog.getByRole('button', { name: 'Zapłacono', exact: true }).click();
  await expect(dialog.getByTestId('paid-chip')).toBeVisible();
  await page.keyboard.press('Escape');
  setPaymentsOnVisitDay(location!.id);
  await page.reload();
  await page.getByRole('button', { name: 'Podsumowanie dnia' }).click();
  await expect(dialog).toContainText(/175,01\s*zł/);
  await expect(dialog).toContainText('EJ Colleague');
  await expect(dialog).toContainText(/3,21\s*zł/);
  await page.keyboard.press('Escape');
  await page.getByTestId('till-close').click();
  await expect(page.getByTestId('till-close-form')).toContainText(/175,01\s*zł/);
  await page.context().clearCookies();
  await calendar((await salon.login('staff')).refreshToken, 320);
  await page.getByRole('button', { name: 'Podsumowanie dnia' }).click();
  await expect(dialog).toContainText(/95,01\s*zł/);
  await expect(dialog).not.toContainText('EJ Colleague');
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('a shop order handed over today is in the day summary as it is in the till, at no specialist', async ({
  page,
  request,
}) => {
  const salon = await createRoleSalon(request);
  const owner = await salon.login('owner');
  const headers = { Authorization: 'Bearer ' + owner.accessToken };
  const [location] = await json<Location[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + location!.id;
  const product = await json<Product>(
    await request.post(base + '/products', {
      headers,
      data: { name: 'Pomada DS', priceGrosze: 5735, stockQuantity: 2 },
    }),
  );
  // An order ready to be picked up: how a client places one is checked elsewhere.
  const order = randomUUID();
  execFileSync('psql', [
    (process.env.DATABASE_URL ?? '').replace(/\?.*$/, ''),
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `INSERT INTO shop_order (id, location_id, token_hash, status, pickup_at, name, email, locale,
       currency, shipping_grosze, total_grosze)
     VALUES ('${order}', '${location!.id}', '${order}', 'accepted', now(), 'Jan DS',
       'jan-ds@example.com', 'pl', 'PLN', 0, 11470);
     INSERT INTO shop_order_item (id, order_id, product_id, name, unit_price_grosze, quantity)
     VALUES ('${randomUUID()}', '${order}', '${product.id}', 'Pomada DS', 5735, 2)`,
  ]);
  await expect(
    await request.post(base + '/shop/orders/' + order + '/status', {
      headers,
      data: { status: 'delivered' },
    }),
  ).toBeOK();

  await page.setViewportSize({ width: 320, height: 900 });
  await expect(
    await page.request.post('/v1/auth/refresh', {
      headers: { cookie: 'bp_refresh=' + owner.refreshToken },
      data: {},
    }),
  ).toBeOK();
  await page.goto('/pl/app/calendar?date=' + salon.today);
  await expect(page.getByTestId('till')).toContainText(/Kasa dnia: 114,70\s*zł/);
  await page.getByRole('button', { name: 'Podsumowanie dnia' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('day-summary-total')).toHaveText(/114,70\s*zł/);
  const products = dialog.getByTestId('day-summary-salon-products');
  await expect(products).toContainText('Bez specjalisty');
  await expect(products).toContainText(/114,70\s*zł/);
  await expect(dialog.getByTestId('day-summary-owner-share')).toContainText(/114,70\s*zł/);
  await expect(dialog.getByTestId('day-summary-payout')).toHaveCount(0);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});
