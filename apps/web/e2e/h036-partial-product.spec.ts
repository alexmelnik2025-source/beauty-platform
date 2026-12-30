import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type {
  BookingConfirmed,
  components,
  Location,
  ProductList,
  Staff,
} from '@beauty/api-client';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { addDays, formatDay, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { waitForEmail } from './mailpit';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

async function setup(request: APIRequestContext) {
  const salon = await createRoleSalon(request);
  const owner = await salon.login('owner');
  const headers = { Authorization: 'Bearer ' + owner.accessToken };
  const [location] = await json<Location[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const path = salon.base + '/locations/' + location!.id;
  const employees = await json<Staff[]>(await request.get(path + '/staff', { headers }));
  const employee = employees.find((s) => s.userId)!;
  const enabled = await json<Location>(
    await request.patch(path, {
      headers,
      data: {
        version: location!.version,
        onlineBookingEnabled: true,
        bookingTerms: 'Regulamin salonu H036.',
        privacyPolicy: 'Polityka prywatności salonu H036.',
      },
    }),
  );
  return {
    path,
    headers,
    owner,
    staff: await salon.login('staff'),
    employee,
    enabled,
    today: salon.today,
    day: addDays(salon.today, 8),
    bookingUrl:
      '/pl/b/' + location!.slug + '?service=' + employee.serviceIds[0] + '&staff=' + employee.id,
  };
}

type Salon = Awaited<ReturnType<typeof setup>>;
test.use({ extraHTTPHeaders: freshAddress(), viewport: { width: 320, height: 800 } });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function showTimes(page: Page, salon: Salon) {
  await page.goto(salon.bookingUrl);
  await button(page, formatDay(salon.day, 'pl-PL')).click();
  await expect(button(page, '10:00')).toBeVisible();
}

async function book(page: Page, salon: Salon) {
  await showTimes(page, salon);
  await button(page, '10:00').click();
  const email = 'h036-web-' + randomUUID() + '@example.com';
  await page.getByLabel('Imię i nazwisko').fill('Jan H036');
  await page.getByLabel('Telefon').fill('600 123 387');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel(/Akceptuję regulamin rezerwacji/).check();
  await button(page, 'Wyślij kod').click();
  const mail = await waitForEmail(email, /Kod potwierdzenia/);
  await page.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
  const pending = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/confirm'),
  );
  await button(page, 'Potwierdź wizytę').click();
  const response = await pending;
  expect(response.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
  const result: BookingConfirmed = await response.json();
  expect(result.appointment).toMatchObject({ date: salon.day, time: '10:00', status: 'confirmed' });
  return result;
}

async function openCalendar(page: Page, refreshToken: string, day: string) {
  await expect(
    await page.request.post('/v1/auth/refresh', {
      headers: { cookie: 'bp_refresh=' + refreshToken },
      data: {},
    }),
  ).toBeOK();
  await page.goto('/pl/app/calendar?date=' + day);
}

test('H036: staff hands over one of two reserved pieces and earns commission on one', async ({
  page: client,
  browser,
  request,
}) => {
  const salon = await setup(request);
  const { path, headers, employee } = salon;
  const desk = await browser.newPage({ extraHTTPHeaders: freshAddress() });
  try {
    await expect(
      await request.put(path + '/reports/commissions/' + employee.id, {
        headers,
        data: { commissionPercent: 40, productCommissionPercent: 10 },
      }),
    ).toBeOK();
    const product = await json<{ id: string }>(
      await request.post(path + '/products', {
        headers,
        data: { name: 'Wosk H036', priceGrosze: 2500, stockQuantity: 2, inSalonShop: true },
      }),
    );
    const visit = await book(client, salon);
    const offer = client.getByTestId('booked-products');
    await offer.getByRole('button', { name: '+ Dodaj produkt do tej wizyty' }).click();
    await offer.getByRole('button', { name: 'Odbiorę przy wizycie: Wosk H036' }).click();
    await expect(offer).toContainText('Czeka w salonie — zapłacisz przy wizycie');

    await offer.getByRole('button', { name: 'Odbiorę przy wizycie: Wosk H036' }).click();
    await expect(offer.getByText('Czeka w salonie — zapłacisz przy wizycie')).toHaveCount(2);
    async function checkStock(stockQuantity: number, reserved: number) {
      const inventory = await json<ProductList>(await request.get(path + '/products', { headers }));
      expect(inventory.products.find((p) => p.id === product.id)?.stockQuantity).toBe(
        stockQuantity,
      );
      expect(inventory.reserved).toEqual(
        reserved ? [{ productId: product.id, quantity: reserved }] : [],
      );
    }
    await checkStock(2, 2);
    // The public client books in the future. Advance only this appointment to yesterday
    // so attendance, payment, handover and reporting can run through their normal screens.
    const day = addDays(salon.today, -1);
    const start = new Date(zonedToInstant(day, 600, visit.appointment.timezone)).toISOString();
    execFileSync(
      'psql',
      [
        (process.env.DATABASE_URL ?? '').split('?')[0]!,
        '-X',
        '-v',
        'ON_ERROR_STOP=1',
        '-v',
        'visit=' + visit.appointment.id,
        '-v',
        'start=' + start,
      ],
      {
        input: `UPDATE appointment SET start_at=:'start'::timestamptz,
      end_at=:'start'::timestamptz + (end_at-start_at),
      blocked_until=:'start'::timestamptz + (blocked_until-start_at)
      WHERE id=:'visit'::uuid;`,
      },
    );
    await openCalendar(desk, salon.staff.refreshToken, day);
    const event = desk.getByTestId('calendar-day').getByRole('button', { name: /Jan H036/ });

    await event.click();
    const card = desk.getByRole('dialog');
    await card.getByRole('button', { name: 'Przyszedł', exact: true }).click();
    const hand = card.getByTestId('visit-to-hand');
    const give = hand.getByRole('button', { name: 'Wydaj i dolicz — Wosk H036' });
    await expect(give).toHaveCount(2);
    await give.first().click();
    await expect(hand.getByText('✓ Wydano')).toHaveCount(1);
    await checkStock(1, 1);
    desk.once('dialog', (dialog) => dialog.accept());
    await hand.getByRole('button', { name: 'Anuluj rezerwację — Wosk H036' }).click();
    await expect(give).toHaveCount(0);
    await expect(hand.getByText('✓ Wydano')).toBeVisible();
    await checkStock(1, 0);
    await card.getByTestId('payment-method').getByRole('button', { name: 'Gotówka' }).click();
    await card.getByRole('button', { name: 'Opłacono', exact: true }).click();
    await expect(button(desk, 'Cofnij opłatę (zwrot)')).toBeVisible();
    const report = await json<components['schemas']['DayReport']>(
      await request.get(path + '/reports/day-report?date=' + day, { headers }),
    );
    expect(report).toMatchObject({
      net: { revenueGrosze: 10500, products: { grossGrosze: 2500 } },
    });
    expect(report.staff.find((p) => p.id === employee.id)).toMatchObject({
      revenueGrosze: 10500,
      productPercent: 10,
      productCommissionGrosze: 250,
      serviceCommissionGrosze: 3200,
      payoutGrosze: 3450,
      rows: [
        {
          visitId: visit.appointment.id,
          paid: true,
          amountGrosze: 10500,
          methods: ['cash'],
          items: [
            { name: 'EJ Cut', quantity: 1 },
            { name: 'Wosk H036', quantity: 1 },
          ],
        },
      ],
    });

    const ownerPage = await browser.newPage({
      extraHTTPHeaders: freshAddress(),
      viewport: { width: 320, height: 800 },
    });
    try {
      await openCalendar(ownerPage, salon.owner.refreshToken, day);
      await ownerPage.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      await button(ownerPage, 'Podsumowanie dnia').click();
      const summary = ownerPage
        .getByRole('dialog')
        .locator('section')
        .filter({
          has: ownerPage.getByRole('heading', { name: employee.displayName, exact: true }),
        });
      await expect(summary).toContainText('Produkty × 1');
      await expect(summary).toContainText(/105,00\s*zł/);
      await expect(summary).toContainText('Prowizja od produktów 10%');
      await expect(summary.getByTestId('day-summary-product-commission')).toHaveText(/2,50\s*zł/);
      await expect(summary.getByTestId('day-summary-payout')).toHaveText(/34,50\s*zł/);
    } finally {
      await ownerPage.close();
    }
  } finally {
    await desk.close();
    await expect(
      await request.patch(path, {
        headers,
        data: { version: salon.enabled.version, onlineBookingEnabled: false },
      }),
    ).toBeOK();
  }
});
