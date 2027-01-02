import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { BookingConfirmed, Location, ProductList, Staff } from '@beauty/api-client';
import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { addDays, formatDay, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { openClientTab } from './client-tabs';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';
import { visitCheckout } from './visit-checkout';

const phone = {
  viewport: { width: 320, height: 844 },
  isMobile: true,
  locale: 'pl-PL',
  timezoneId: 'Europe/Warsaw',
};
test.use({ ...phone, extraHTTPHeaders: freshAddress() });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const note = 'I024: bez maszynki przy skroniach';
const wax = 'Wosk I024';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

// Advance the visit to its appointment time without changing the app or the server clock.
function moveVisit(id: string, day: string) {
  const db = (process.env.DATABASE_URL ?? '').split('?')[0]!;
  if (!new URL(db).pathname.endsWith('_e2e')) throw new Error('Use an isolated e2e database');
  const start = new Date(zonedToInstant(day, 600, phone.timezoneId)).toISOString();
  expect(
    execFileSync(
      'psql',
      [db, '-XAtq', '-v', 'ON_ERROR_STOP=1', '-v', 'visit=' + id, '-v', 'start=' + start],
      {
        encoding: 'utf8',
        input: `UPDATE appointment SET start_at=:'start'::timestamptz,
               end_at=:'start'::timestamptz+(end_at-start_at),
               blocked_until=:'start'::timestamptz+(blocked_until-start_at)
             WHERE id=:'visit'::uuid AND status='confirmed' RETURNING id;`,
      },
    ).trim(),
  ).toBe(id);
}

async function open(page: Page, url: string) {
  await page.goto(url);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
}

test('I024: a returning client repeats a visit, reserves last time’s wax and spends the earned bonus', async ({
  request,
  browser,
  page: client,
}) => {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const [location] = await json<Location[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + location!.id;
  const team = await json<Staff[]>(await request.get(base + '/staff', { headers }));
  const specialist = team.find((s) => s.userId)!;
  const members = await json<{ role: string; membershipId: string; version: number }[]>(
    await request.get(salon.base + '/members', { headers }),
  );
  const member = members.find((m) => m.role === 'staff')!;
  await expect(
    await request.put(salon.base + '/members/' + member.membershipId + '/permissions', {
      headers,
      data: {
        version: member.version,
        staffCategoryId: null,
        overrides: { viewClientNotes: true, viewOwnEarnings: true },
      },
    }),
  ).toBeOK();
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
  const product = await json<{ id: string }>(
    await request.post(base + '/products', {
      headers,
      data: { name: wax, priceGrosze: 2500, stockQuantity: 2, inSalonShop: true },
    }),
  );
  const email = 'i024-' + randomUUID() + '@example.com';
  await expect(
    await request.post('/v1/client/auth/code', { data: { email, locale: 'pl' } }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Kod logowania/);
  const { token } = await json<{ token: string }>(
    await request.post('/v1/client/auth/verify', {
      data: { email, code: /\b(\d{6})\b/.exec(mail.text)![1], clientType: 'mobile' },
    }),
  );
  const auth = { Authorization: 'Bearer ' + token };
  const balance = async () => json(await request.get('/v1/client/loyalty', { headers: auth }));
  async function stock(quantity: number, reserved: number) {
    const inventory = await json<ProductList>(await request.get(base + '/products', { headers }));
    expect(inventory.products.find((p) => p.id === product.id)?.stockQuantity).toBe(quantity);
    expect(inventory.reserved).toEqual(
      reserved ? [{ productId: product.id, quantity: reserved }] : [],
    );
  }
  const day = addDays(salon.today, 8);
  const yesterday = addDays(salon.today, -1);
  const staff = await browser.newPage({ ...phone, extraHTTPHeaders: freshAddress() });
  const owner = await browser.newPage({ ...phone, extraHTTPHeaders: freshAddress() });
  const business = await serveApp('mobile-business');
  const app = await serveApp('mobile-client');
  const enabled = await json<Location>(
    await request.patch(base, {
      headers,
      data: {
        version: location!.version,
        onlineBookingEnabled: true,
        bookingTerms: 'Regulamin I024',
        privacyPolicy: 'Polityka prywatności I024',
      },
    }),
  );
  try {
    const serviceId = specialist.serviceIds[0];
    const { holdId, holdToken } = await json<{ holdId: string; holdToken: string }>(
      await request.post('/v1/public/locations/' + enabled.slug + '/holds', {
        headers: auth,
        data: {
          staffId: specialist.id,
          serviceId,
          start: new Date(zonedToInstant(day, 600, phone.timezoneId)).toISOString(),
        },
      }),
    );
    await expect(
      await request.post('/v1/client/holds/' + holdId + '/confirm', {
        headers: auth,
        data: {
          holdToken,
          name: 'Jan I024',
          phone: '+48600100024',
          locale: 'pl',
          acceptTerms: true,
        },
      }),
    ).toBeOK();
    moveVisit(holdId, addDays(yesterday, -14));
    const path = base + '/appointments/' + holdId;
    const first = await json<{ version: number; customer: { id: string } }>(
      await request.get(path, { headers }),
    );
    const customer = salon.base + '/customers/' + first.customer.id;
    const card = await json<{ version: number }>(await request.get(customer, { headers }));
    await expect(
      await request.patch(customer, { headers, data: { version: card.version, note } }),
    ).toBeOK();
    await expect(
      await request.put(path + '/used-products/' + product.id, { headers, data: { used: true } }),
    ).toBeOK();
    const completed = await json<{ version: number }>(
      await request.post(path + '/status', {
        headers,
        data: { version: first.version, status: 'completed' },
      }),
    );
    await expect(
      await request.post(path + '/payment', {
        headers,
        data: { version: completed.version, paid: true },
      }),
    ).toBeOK();
    expect(await balance()).toMatchObject({ items: [{ balance: 8, lifetimeEarned: 8 }] });

    await client.addInitScript(
      (value) => localStorage.setItem('beauty.client.session', value),
      token,
    );
    await open(client, app.url);
    await openClientTab(client, 'visits');
    await client.getByRole('tab', { name: 'Minione' }).click();
    const row = client.getByRole('button', { name: /10:00 EJ Cut, Studio EJ/ });
    await row.click();
    await expect(client.getByTestId('used-products')).toContainText(wax);
    await expect(client.getByText(note)).toHaveCount(0);
    // After a visit the nearest times are offered at once; the whole calendar is one tap away.
    await button(client, 'Inny termin').click();
    await button(client, formatDay(day, 'pl-PL')).click();
    await button(client, '10:00').click();
    await client.getByTestId('summary-products').click();
    await expect(client.getByText('Czym Cię stylizowaliśmy ostatnio')).toBeVisible();
    await button(client, 'Odbiorę przy wizycie: ' + wax).click();
    await client.getByTestId('summary-code').click();
    await client.getByRole('button', { name: /Zapłać bonusami.*8/ }).click();
    const confirmation = client.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/confirm'),
    );
    await button(client, 'Umów wizytę').click();
    const response = await confirmation;
    expect(response.status()).toBe(200);
    const { appointment } = (await response.json()) as BookingConfirmed;
    expect(appointment.id).not.toBe(holdId);
    expect(appointment).toMatchObject({
      date: day,
      time: '10:00',
      staff: { id: specialist.id },
      service: { id: serviceId },
      status: 'confirmed',
    });
    await expect(client.getByText(/Produkty czekają na Ciebie w salonie: 1/)).toBeVisible();
    const visit = async () =>
      json(await request.get('/v1/client/appointments/' + appointment.id, { headers: auth }));
    expect(await visit()).toMatchObject({ reservedBonusGrosze: 800 });
    await stock(2, 1);
    await open(client, app.url);
    await openClientTab(client, 'visits');
    await row.click();
    const products = client.getByTestId('visit-products');
    await expect(products).toContainText(wax);
    await expect(products).toContainText('Czeka w salonie');
    await expect(client.getByText(note)).toHaveCount(0);

    const desks = [staff, owner];
    async function showVisit(page: Page) {
      await open(page, business.url);
      await page.getByRole('button', { name: /Jan I024 · EJ Cut( · .+)?$/ }).click();
      await expect(page.getByRole('heading', { name: '10:00–10:30' })).toBeVisible();
    }
    await Promise.all(
      desks.map(async (page) => {
        const { refreshToken } = await salon.login(page === owner ? 'owner' : 'staff');
        await seedBusinessLocale(page);
        await page.addInitScript((value) => {
          const key = 'beauty.business.refreshToken';
          if (!localStorage.getItem(key)) localStorage.setItem(key, value);
        }, refreshToken);
        await page.clock.setFixedTime(new Date(day + 'T11:00:00Z'));
        await showVisit(page);
        await expect(page.getByTestId('visit-to-hand')).toContainText(wax);
        await button(page, 'Karta klienta: Jan I024').click();
        await expect(page.getByText(note, { exact: true })).toBeVisible();
      }),
    );
    moveVisit(appointment.id, yesterday);
    await Promise.all(
      desks.map(async (page) => {
        await page.clock.setFixedTime(new Date(yesterday + 'T11:00:00Z'));
        await showVisit(page);
      }),
    );
    await button(staff, 'Przyszedł').click();
    await button(staff, 'Wydaj — ' + wax).click();
    await button(staff, 'Gotowe, wydano').click();
    await expect(staff.getByText('✓ Wydano')).toBeVisible();
    await stock(1, 0);
    expect(await visit()).toMatchObject({ status: 'completed', paidBonusGrosze: 800 });
    await showVisit(owner);
    await expect(owner.getByTestId('visit-to-hand')).toContainText('✓ Wydano');
    // 80 zł for the service + 25 zł for the wax − 8 zł in bonuses.
    const checkout = visitCheckout(owner);
    await checkout.open.click();
    await checkout.method('cash').click();
    await expect(checkout.pay).toHaveAccessibleName(/^97,00/);
    await checkout.pay.click();
    await expect(owner.getByText(/✓ Opłacono/)).toBeVisible();
    await showVisit(staff);
    await expect(staff.getByText(/✓ Opłacono/)).toBeVisible();
    await expect(staff.getByTestId('visit-to-hand')).toContainText('✓ Wydano');
    expect(await visit()).toMatchObject({
      status: 'completed',
      paidBonusGrosze: 800,
      payment: { bonusGrosze: 800, earnedBonusGrosze: 970 },
    });
    expect(await balance()).toMatchObject({ items: [{ balance: 9.7, lifetimeEarned: 17.7 }] });
    await stock(1, 0);
    await open(client, app.url);
    await openClientTab(client, 'visits');
    await client.getByRole('tab', { name: 'Minione' }).click();
    await expect(row).toHaveCount(2);
    await row.first().click();
    await expect(products).toContainText(wax);
    await expect(products).toContainText('Kupione');
    await expect(client.getByText(/^−8\s*zł$/)).toBeVisible();
    await expect(client.getByText(/^\+9,70\s*zł$/)).toBeVisible();
    await expect(client.getByText(note)).toHaveCount(0);
  } finally {
    business.server.close();
    app.server.close();
    await Promise.all([staff.close(), owner.close()]);
    await expect(
      await request.patch(base, {
        headers,
        data: { version: enabled.version, onlineBookingEnabled: false },
      }),
    ).toBeOK();
  }
});
