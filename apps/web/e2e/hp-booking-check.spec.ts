import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { BookingConfirmed, Location, ProductList, Staff } from '@beauty/api-client';
import {
  expect,
  test as base,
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
        bookingTerms: 'Regulamin salonu HP.',
        privacyPolicy: 'Polityka prywatności salonu HP.',
      },
    }),
  );
  return {
    path,
    headers,
    owner,
    enabled,
    today: salon.today,
    day: addDays(salon.today, 8),
    bookingUrl:
      '/pl/b/' + location!.slug + '?service=' + employee.serviceIds[0] + '&staff=' + employee.id,
  };
}

type Salon = Awaited<ReturnType<typeof setup>>;
const test = base.extend<{ salon: Salon; desk: Page }>({
  desk: async ({ browser }, use) => {
    const page = await browser.newPage({ locale: 'pl-PL', extraHTTPHeaders: freshAddress() });
    try {
      await use(page);
    } finally {
      await page.close();
    }
  },
  salon: async ({ request }, use) => {
    const salon = await setup(request);
    try {
      await use(salon);
    } finally {
      await expect(
        await request.patch(salon.path, {
          headers: salon.headers,
          data: { version: salon.enabled.version, onlineBookingEnabled: false },
        }),
      ).toBeOK();
    }
  },
});
test.use({ extraHTTPHeaders: freshAddress() });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function showTimes(page: Page, salon: Salon) {
  await page.goto(salon.bookingUrl);
  await button(page, formatDay(salon.day, 'pl-PL')).click();
  await expect(button(page, '10:00')).toBeVisible();
}

async function book(page: Page, salon: Salon) {
  await showTimes(page, salon);
  await button(page, '10:00').click();
  const email = 'hp-web-' + randomUUID() + '@example.com';
  await page.getByLabel('Imię i nazwisko').fill('Jan HP');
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

async function openCalendar(page: Page, salon: Salon, date: string) {
  await expect(
    await page.request.post('/v1/auth/refresh', {
      headers: { cookie: 'bp_refresh=' + salon.owner.refreshToken },
      data: {},
    }),
  ).toBeOK();
  await page.goto('/pl/app/calendar?date=' + date);
  const event = page.getByTestId('calendar-day').getByRole('button', { name: /Jan HP/ });
  await expect(event).toBeVisible();
  return event;
}

test('HP: two clients see the same free slot, only the first can book it', async ({
  desk,
  page,
  browser,
  salon,
}) => {
  const other = await browser.newPage({ locale: 'pl-PL', extraHTTPHeaders: freshAddress() });
  try {
    await showTimes(other, salon);
    const visit = await book(page, salon);
    const pending = other.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/holds'),
    );
    await button(other, '10:00').click();
    const refused = await pending;
    expect(refused.status()).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: 'SLOT_TAKEN' } });
    await expect(other.getByText('Ten termin właśnie się zajął. Wybierz inny.')).toBeVisible();
    await button(other, formatDay(salon.day, 'pl-PL')).click();
    await expect(button(other, '10:00')).toHaveCount(0);
    await expect(button(other, '10:30')).toBeVisible();
    await page.goto('/pl/m/' + visit.manageToken);
    await expect(page.locator('.summary').first()).toContainText('Potwierdzona');
    await openCalendar(desk, salon, salon.day);
    await expect(
      desk.getByTestId('calendar-day').getByRole('button', { name: /10:00–10:30/ }),
    ).toHaveCount(1);
  } finally {
    await other.close();
  }
});

test('HP: HH opens the time menu, selects a range and persists a moved and resized web booking', async ({
  page: client,
  desk,
  salon,
}) => {
  const visit = await book(client, salon);
  const event = await openCalendar(desk, salon, salon.day);
  await expect(event).toContainText('10:00–10:30');
  await event.scrollIntoViewIfNeeded();
  const box = (await event.boundingBox())!;
  const x = box.x + box.width / 2;
  // The calendar grid is 80 CSS pixels per hour; anchor free-time gestures to the booked visit.
  const eleven = box.y + 80 + 2;
  await desk.mouse.click(x, eleven);
  const menu = desk.getByRole('dialog', { name: '11:00' });
  for (const name of ['Nowa wizyta', 'Zablokuj czas', 'Dzień wolny / nieobecność']) {
    await expect(menu.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await desk.keyboard.press('Escape');
  async function drag(fromX: number, fromY: number, minutes: number) {
    await desk.mouse.move(fromX, fromY);
    await desk.mouse.down();
    await desk.mouse.move(fromX, fromY + (minutes * 80) / 60, { steps: 6 });
    await desk.mouse.up();
  }
  await drag(x, eleven, 45);
  await menu.getByRole('button', { name: 'Zablokuj czas' }).click();
  const dialog = desk.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Rezerwacja czasu');
  await expect(dialog.getByRole('combobox', { name: 'Początek', exact: true })).toHaveValue('660');
  await expect(dialog.getByRole('combobox', { name: 'Koniec', exact: true })).toHaveValue('705');
  await dialog.getByRole('button', { name: 'Zamknij' }).click();

  await event.scrollIntoViewIfNeeded();
  const body = (await event.boundingBox())!;
  await drag(body.x + body.width / 2, body.y + body.height / 2, 60);
  await expect(event).toContainText('11:00–11:30');
  await expect(desk.getByRole('button', { name: 'Cofnij' })).toBeVisible();
  const handle = desk.getByRole('slider', { name: /Jan HP/ });
  await handle.scrollIntoViewIfNeeded();
  const grip = (await handle.boundingBox())!;
  const resize = desk.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      r.url().endsWith('/appointments/' + visit.appointment.id + '/reschedule'),
  );
  await drag(grip.x + grip.width / 2, grip.y + grip.height / 2, 15);
  expect((await resize).status()).toBe(200);
  await expect(handle).toHaveAttribute('aria-valuetext', '11:45');
  await desk.reload();
  await expect(event).toContainText('11:00–11:45');
  await client.goto('/pl/m/' + visit.manageToken);
  await expect(client.locator('.summary').first()).toContainText('11:00');
});

test('HP: salon pickup is handed out once and service plus product reconcile to the grosz', async ({
  page: client,
  desk,
  request,
  salon,
}) => {
  const { path, headers } = salon;
  const product = await json<{ id: string }>(
    await request.post(path + '/products', {
      headers,
      data: { name: 'Wosk HP', priceGrosze: 1729, stockQuantity: 2, inSalonShop: true },
    }),
  );
  const visit = await book(client, salon);
  const offer = client.getByTestId('booked-products');
  await offer.getByRole('button', { name: '+ Dodaj produkt do tej wizyty' }).click();
  await offer.getByRole('button', { name: 'Odbiorę przy wizycie: Wosk HP' }).click();
  await expect(offer).toContainText('Czeka w salonie — zapłacisz przy wizycie');
  await expect(offer).toContainText(/17,29\s*zł/);

  // The public client books in the future. Advance only this appointment to yesterday
  // so attendance, payment, handover and the till can run through their normal screens.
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
  const event = await openCalendar(desk, salon, day);
  await event.click();
  const card = desk.getByRole('dialog');
  await card.getByRole('button', { name: 'Przyszedł', exact: true }).click();
  await card.getByTestId('payment-method').getByRole('button', { name: 'Gotówka' }).click();
  await card.getByRole('button', { name: 'Opłacono', exact: true }).click();
  const till = desk.getByTestId('till');
  await expect(card.getByTestId('paid-chip')).toBeVisible();
  await expect(till).toContainText(/Kasa dnia: 0,00\s*zł/);
  const paymentDay = path + '/reports/till-close?date=' + salon.today;
  expect(await json(await request.get(paymentDay, { headers }))).toMatchObject({
    visitsCashGrosze: 8000,
  });
  const hand = card.getByTestId('visit-to-hand');
  await hand.getByRole('button', { name: 'Wydaj i dolicz — Wosk HP' }).click();
  await expect(hand.getByText('✓ Wydano')).toHaveCount(1);
  await desk.reload();
  await event.click();
  await expect(hand.getByRole('button', { name: 'Wydaj i dolicz — Wosk HP' })).toHaveCount(0);
  await expect(hand.getByText('✓ Wydano')).toBeVisible();
  await card.getByRole('button', { name: 'Zamknij' }).click();
  await client.goto('/pl/m/' + visit.manageToken);
  const row = client.getByTestId('visit-products').getByRole('listitem');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Wosk HP');
  await expect(row).toContainText('Odebrane');
  const inventory = await json<ProductList>(await request.get(path + '/products', { headers }));
  expect(inventory.products).toContainEqual(
    expect.objectContaining({ id: product.id, stockQuantity: 1 }),
  );

  await desk.goto('/pl/app/calendar?date=' + salon.today);
  await expect(till).toContainText(/Kasa dnia: 97,29\s*zł/);
  await till.getByRole('button', { name: 'Zamknij kasę' }).click();
  const form = desk.getByTestId('till-close-form');
  await expect(form).toContainText(/W tym produkty sprzedane przy wizytach: 17,29\s*zł/);
  await form.getByLabel(/Gotówka w kasie/).fill('97,29');
  await form.getByRole('button', { name: 'Zapisz' }).click();
  await expect(till.getByTestId('till-diff')).toHaveText('zgadza się');
  const saved = await request.get(paymentDay, { headers });
  await expect(saved).toBeOK();
  expect(await saved.json()).toMatchObject({
    visitsProductsGrosze: 1729,
    visitsCashGrosze: 9729,
    expectedCashGrosze: 9729,
    close: { countedCashGrosze: 9729, expectedCashGrosze: 9729, differenceGrosze: 0 },
  });
});
