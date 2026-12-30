import { randomUUID } from 'node:crypto';
import type { BookingConfirmed, Location, Staff } from '@beauty/api-client';
import { expect, test, type APIResponse } from '@playwright/test';
import { addDays } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { waitForEmail } from './mailpit';
import { seedVerifiedSeller } from './verified-seller';

test.use({ viewport: { width: 320, height: 800 }, extraHTTPHeaders: freshAddress() });

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test('H032: client cancellation frees the slot, stock, bonuses and single-use promo', async ({
  page,
  request,
}) => {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const [location] = await json<Location[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const path = salon.base + '/locations/' + location!.id;
  const staff = await json<Staff[]>(await request.get(path + '/staff', { headers }));
  const employee = staff.find((s) => s.userId)!;
  const serviceId = employee.serviceIds[0]!;
  const staffId = employee.id;
  // Same weekday as the fixture's shift, one week after its existing bookings.
  const day = addDays(salon.today, 8);
  const publicPath = '/v1/public/locations/' + location!.slug;
  const enabled = await json<Location>(
    await request.patch(path, {
      headers,
      data: {
        version: location!.version,
        onlineBookingEnabled: true,
        bookingTerms: 'Regulamin salonu testowego.',
        privacyPolicy: 'Polityka prywatności salonu testowego.',
      },
    }),
  );
  try {
    seedVerifiedSeller(location!.id);
    const product = await json<{ id: string }>(
      await request.post(path + '/products', {
        headers,
        data: { name: 'Pomada', stockQuantity: 2, inSalonShop: true, priceGrosze: 3500 },
      }),
    );
    const code = 'WINTER';
    await expect(
      await request.post(path + '/promo-codes', {
        headers,
        data: {
          code,
          percent: 20,
          amountGrosze: null,
          serviceIds: [],
          validUntil: null,
          maxUses: 1,
          oncePerClient: true,
        },
      }),
    ).toBeOK();
    const loyalty = salon.base + '/loyalty';
    const program = await json<{ version: number }>(
      await request.get(loyalty + '/program', { headers }),
    );
    await expect(
      await request.put(loyalty + '/program', {
        headers,
        data: {
          version: program.version,
          enabled: true,
          spendPercent: 50,
          minimumBalanceGrosze: 0,
          spendServices: true,
        },
      }),
    ).toBeOK();
    const person = {
      name: 'Anna Testowa',
      phone: '+48600123499',
      email: 'h032-' + randomUUID() + '@example.com',
    };
    const customer = await json<{ id: string }>(
      await request.post(salon.base + '/customers', { headers, data: person }),
    );
    const bonusGrosze = 1000;
    const accountPath = loyalty + '/accounts/' + customer.id;
    await expect(
      await request.post(accountPath + '/adjustments', {
        headers,
        data: { points: bonusGrosze / 100, reason: 'Karta papierowa' },
      }),
    ).toBeOK();
    const email = person.email;
    await expect(
      await request.post('/v1/client/auth/code', { data: { email, locale: 'pl' } }),
    ).toBeOK();
    const mail = await waitForEmail(email, /Kod logowania/);
    const login = await json<{ token: string }>(
      await request.post('/v1/client/auth/verify', {
        data: { email, code: /\b\d{6}\b/.exec(mail.text)?.[0], clientType: 'mobile' },
      }),
    );
    const client = { Authorization: 'Bearer ' + login.token };
    async function slots() {
      const result = await json<{ slots: { time: string; start: string }[] }>(
        await request.get(publicPath + '/availability', {
          params: { staffId, serviceId, from: day, to: day },
        }),
      );
      return result.slots;
    }
    const start = (await slots()).find((s) => s.time === '10:00')!.start;
    const item = { productId: product.id, quantity: 2 };
    async function book() {
      const hold = await json<{ holdId: string; holdToken: string }>(
        await request.post(publicPath + '/holds', { data: { staffId, serviceId, start } }),
      );
      const visit = await json<BookingConfirmed>(
        await request.post('/v1/client/holds/' + hold.holdId + '/confirm', {
          headers: client,
          data: {
            ...person,
            locale: 'pl',
            acceptTerms: true,
            holdToken: hold.holdToken,
            products: [item],
            promoCode: { code },
            bonusGrosze,
          },
        }),
      );
      expect(visit.products).toMatchObject([{ ...item, status: 'reserved' }]);
      expect(visit.appointment.promoCode).toMatchObject({ code, discountGrosze: 1600 });
      const details = await json(
        await request.get('/v1/client/appointments/' + visit.appointment.id, { headers: client }),
      );
      expect(details).toMatchObject({ status: 'confirmed', reservedBonusGrosze: bonusGrosze });
      return visit;
    }
    async function checkSalon({
      held,
      uses,
      balance,
    }: {
      held: number;
      uses: number;
      balance: number;
    }) {
      const account = await json(await request.get(accountPath, { headers }));
      expect(account).toMatchObject({ balance });
      const stock = await json(
        await request.get(path + '/shop/stock/products/' + product.id, { headers }),
      );
      expect(stock).toMatchObject({ stockQuantity: 2, held, free: 2 - held });
      const codes = await json(await request.get(path + '/promo-codes', { headers }));
      expect(codes).toMatchObject([{ code, maxUses: 1, uses }]);
    }

    const first = await book();
    expect(await slots()).not.toContainEqual(expect.objectContaining({ start }));
    await checkSalon({ held: 2, uses: 1, balance: 0 });

    await page.goto('/pl/m/' + first.manageToken);
    await page.addStyleTag({ content: 'html {font-size:200% !important}' });
    await page.getByRole('button', { name: 'Odwołaj wizytę' }).click();
    await page.getByRole('button', { name: 'Tak, odwołaj' }).click();
    await expect(page.getByText('Wizyta odwołana.', { exact: true })).toBeVisible();

    await checkSalon({ held: 0, uses: 0, balance: bonusGrosze / 100 });
    expect(await slots()).toContainEqual(expect.objectContaining({ start }));
    const next = await book();
    expect(next.appointment.id).not.toBe(first.appointment.id);
    await checkSalon({ held: 2, uses: 1, balance: 0 });
  } finally {
    await expect(
      await request.patch(path, {
        headers,
        data: { version: enabled.version, onlineBookingEnabled: false },
      }),
    ).toBeOK();
  }
});
