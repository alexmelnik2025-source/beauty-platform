import { randomUUID } from 'node:crypto';
import type { BookingConfirmed, Location, Staff } from '@beauty/api-client';
import { expect, test, type APIResponse } from '@playwright/test';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

test.use({
  viewport: { width: 320, height: 844 },
  isMobile: true,
  extraHTTPHeaders: freshAddress(),
});

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

for (const paid of [true, false]) {
  test(
    paid
      ? 'J028: book a service with two units of a product and a fractional bonus'
      : 'J028: book a free service without a saved contact or products',
    async ({ page, request }) => {
      const salon = await createRoleSalon(request);
      const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
      const [location] = await json<Location[]>(
        await request.get(salon.base + '/locations', { headers }),
      );
      const base = salon.base + '/locations/' + location!.id;
      const team = await json<Staff[]>(await request.get(base + '/staff', { headers }));
      const specialist = team.find((s) => s.userId)!;
      const email = 'j028-' + randomUUID() + '@example.com';
      const wax = 'Wosk J028';
      let productId: string | undefined;
      let serviceId = specialist.serviceIds[0];
      if (paid) {
        await expect(
          await request.put(salon.base + '/loyalty/program', {
            headers,
            data: {
              version: 0,
              enabled: true,
              cashbackPercent: 10,
              spendPercent: 30,
              minimumBalanceGrosze: 0,
            },
          }),
        ).toBeOK();
        const customer = await json<{ id: string }>(
          await request.post(salon.base + '/customers', {
            headers,
            data: { name: 'Ola Nowak', phone: '+48600300428', email },
          }),
        );
        await expect(
          await request.post(salon.base + '/loyalty/accounts/' + customer.id + '/adjustments', {
            headers,
            data: { points: 8.25, reason: 'Start programu' },
          }),
        ).toBeOK();
        const product = await json<{ id: string }>(
          await request.post(base + '/products', {
            headers,
            data: { name: wax, priceGrosze: 1250, stockQuantity: 2, inSalonShop: true },
          }),
        );
        productId = product.id;
      } else {
        const service = await json<{ id: string }>(
          await request.post(base + '/services', {
            headers,
            data: {
              name: 'Konsultacja ' + 'A'.repeat(88),
              priceGrosze: 0,
              durationMinutes: 30,
              staffIds: [specialist.id],
            },
          }),
        );
        serviceId = service.id;
      }
      await expect(
        await request.post('/v1/client/auth/code', { data: { email, locale: 'pl' } }),
      ).toBeOK();
      const mail = await waitForEmail(email, /Kod logowania/);
      const { token } = await json<{ token: string }>(
        await request.post('/v1/client/auth/verify', {
          data: { email, code: /\b(\d{6})\b/.exec(mail.text)![1], clientType: 'mobile' },
        }),
      );
      await page.addInitScript(
        (value) => localStorage.setItem('beauty.client.session', value),
        token,
      );
      const app = await serveApp('mobile-client');
      try {
        const enabled = await json<Location>(
          await request.patch(base, {
            headers,
            data: {
              version: location!.version,
              onlineBookingEnabled: true,
              bookingTerms: 'Regulamin J028',
              privacyPolicy: 'Polityka prywatności J028',
            },
          }),
        );
        await page.goto(app.url + '/pl/b/' + enabled.slug);
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await button('Umów wizytę').click();
        await page.getByRole('button', { name: paid ? /^EJ Cut,/ : /^Konsultacja / }).click();
        await page.getByRole('button', { name: /^EJ Staff(?:,|$)/ }).click();
        await button('09:00').click();
        if (!paid) {
          await page.getByLabel('Imię i nazwisko').fill('Ola Nowak');
          await page.getByLabel('Telefon', { exact: true }).fill('600 300 428');
          await button('Dalej').click();
        }
        if (paid) {
          await page.getByTestId('summary-products').click();
          await button('Kup więcej produktów').click();
          const picker = page.getByTestId('booking-product-picker');
          const add = picker.getByRole('button', { name: 'Odbiorę przy wizycie: ' + wax });
          await add.click();
          await add.click();
          await picker.getByRole('button', { name: 'Gotowe' }).click();
          await expect(page.getByText(/25\s*zł po usłudze/)).toBeVisible();
          await page.getByTestId('summary-code').click();
          await page.getByRole('button', { name: /Zapłać bonusami.*8,25/ }).click();
        }
        const confirmation = page.waitForResponse(
          (r) => r.request().method() === 'POST' && r.url().endsWith('/confirm'),
        );
        await button('Umów wizytę').click();
        const response = await confirmation;
        expect(response.status()).toBe(200);
        const { appointment, products } = (await response.json()) as BookingConfirmed;
        expect(appointment).toMatchObject({
          status: 'confirmed',
          time: '09:00',
          staff: { id: specialist.id },
          service: { id: serviceId, priceGrosze: paid ? 8000 : 0 },
        });
        await expect(page.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
        if (paid) {
          expect(products).toMatchObject([{ productId, quantity: 2, status: 'reserved' }]);
          await expect(page.getByText(/Produkty czekają na Ciebie w salonie: 2/)).toBeVisible();
        }
        const visit = await json(
          await request.get('/v1/client/appointments/' + appointment.id, {
            headers: { Authorization: 'Bearer ' + token },
          }),
        );
        expect(visit).toMatchObject({ reservedBonusGrosze: paid ? 825 : 0 });
      } finally {
        app.server.close();
        const current = await json<Location>(await request.get(base, { headers }));
        await expect(
          await request.patch(base, {
            headers,
            data: { version: current.version, onlineBookingEnabled: false },
          }),
        ).toBeOK();
      }
    },
  );
}
