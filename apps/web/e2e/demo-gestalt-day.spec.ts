import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { addDays, formatDay, formatPrice } from '../lib/time';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { setPaymentOnVisitDay } from './till-fixture';

type Salon = {
  slug: string;
  email: string;
  organizationId: string;
  locationId: string;
  staffId: string;
  serviceId: string;
  today: string;
  photos: Record<string, string>;
};

const seedScript = resolve('../api/scripts/demo-gestalt/index.mjs');

test('demo seed refuses a production environment, a remote database and connection overrides', () => {
  const local = 'postgresql://localhost/beauty_test';
  for (const [mode, url] of [
    ['production', local],
    ['test', 'postgresql://demo.example.invalid/beauty_test'],
    ['development', 'postgresql://localhost/beauty_production'],
    ['test', local + '?host=demo.example.invalid'],
  ] as const) {
    const run = spawnSync(process.execPath, [seedScript, '--offline'], {
      env: { ...process.env, NODE_ENV: mode, DATABASE_URL: url },
      encoding: 'utf8',
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('Refusing to seed');
  }
});

test('GESTALT salon day: book, reschedule, collect a product and balance the till', async ({
  page: client,
  browser,
}) => {
  // CI has built the API. Seed an independent tenant using the same guarded entry point as the CLI.
  const salon: Salon = JSON.parse(
    execFileSync(process.execPath, [seedScript, '--e2e'], {
      encoding: 'utf8',
    }),
  );
  expect(Object.values(salon.photos)).toEqual(Array(5).fill('demo'));
  const base = '/v1/organizations/' + salon.organizationId + '/locations/' + salon.locationId;
  const owner = await browser.newPage({ extraHTTPHeaders: freshAddress() });
  await client.setExtraHTTPHeaders(freshAddress());
  const clientEmail = 'hu-' + randomUUID() + '@example.invalid';
  const clientName = 'Mira Demo HU';
  const product = 'Pasta matowa';
  const money = (grosze: number) => formatPrice(grosze, 'PLN', 'pl-PL');
  await expect(
    await owner.request.post('/v1/auth/code', { data: { email: salon.email } }),
  ).toBeOK();
  const mail = await waitForEmail(salon.email, /Kod logowania do aplikacji salonu/);
  const login = await owner.request.post('/v1/auth/code/verify', {
    data: { email: salon.email, code: /Kod: (\d{6})/.exec(mail.text)![1] },
  });
  await expect(login).toBeOK();
  const headers = { Authorization: 'Bearer ' + (await login.json()).accessToken };
  try {
    await client.goto(
      '/pl/b/' + salon.slug + '?service=' + salon.serviceId + '&staff=' + salon.staffId,
    );
    const firstDate = addDays(salon.today, 2);
    await client.getByRole('button', { name: formatDay(firstDate, 'pl-PL'), exact: true }).click();
    await client.getByRole('button', { name: '16:45', exact: true }).click();
    await client.getByLabel('Imię i nazwisko').fill(clientName);
    await client.getByLabel('Telefon').fill('+12025550199');
    await client.getByLabel('E-mail').fill(clientEmail);
    await client.getByLabel(/Akceptuję regulamin rezerwacji/).check();
    await client.getByRole('button', { name: 'Wyślij kod' }).click();
    const code = await waitForEmail(clientEmail, /Kod potwierdzenia/);
    await client.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(code.text)![1]!);
    const [confirmation] = await Promise.all([
      client.waitForResponse(
        (r) => r.url().endsWith('/confirm') && r.request().method() === 'POST',
      ),
      client.getByRole('button', { name: 'Potwierdź wizytę' }).click(),
    ]);
    expect(confirmation.ok()).toBe(true);
    const { appointment, manageToken } = await confirmation.json();
    expect(appointment).toMatchObject({ date: firstDate, time: '16:45' });
    const offer = client.getByTestId('booked-products');
    await offer.getByRole('button', { name: '+ Dodaj produkt do tej wizyty' }).click();
    await offer.getByRole('button', { name: 'Odbiorę przy wizycie: ' + product }).click();
    await expect(offer.getByText('Czeka w salonie — zapłacisz przy wizycie')).toBeVisible();

    await client.goto('/pl/m/' + manageToken);
    await client.getByRole('button', { name: 'Zmień termin' }).click();
    const movedDate = addDays(firstDate, 1);
    await client.getByRole('button', { name: formatDay(movedDate, 'pl-PL'), exact: true }).click();
    await client.getByRole('button', { name: '16:50', exact: true }).click();
    await client.getByRole('button', { name: 'Tak, przenieś' }).click();
    await expect(client.getByText('Termin zmieniony.')).toBeVisible();
    await expect(client.getByTestId('visit-products').getByRole('listitem')).toContainText(product);
    await owner.goto('/pl/app/calendar?date=' + firstDate);
    const day = owner.getByTestId('calendar-day');
    await expect(day).toBeVisible();
    await expect(day.getByRole('button', { name: new RegExp(clientName) })).toHaveCount(0);
    await owner.goto('/pl/app/calendar?date=' + movedDate);
    await expect(day.getByRole('button', { name: new RegExp(clientName) })).toContainText('16:50');

    // Replay the arrival without waiting three days. Keep the visit, customer, staff, service
    // duration and reservation; shift only this tenant's confirmed booking, after yesterday's shift.
    const tillDate = addDays(salon.today, -1);
    const sql = (query: string) =>
      execFileSync(
        'psql',
        [
          process.env.DATABASE_URL!.split('?')[0]!,
          '-XAtq',
          '-v',
          'ON_ERROR_STOP=1',
          '-v',
          'loc=' + salon.locationId,
          '-v',
          'visit=' + appointment.id,
          '-v',
          'day=' + tillDate,
        ],
        { input: query, encoding: 'utf8' },
      ).trim();
    const shifted =
      sql(`WITH target AS (SELECT (:'day'::date + time '18:30') AT TIME ZONE 'Europe/Warsaw' AS t)
      UPDATE appointment SET start_at=t, end_at=t+(end_at-start_at), blocked_until=t+(blocked_until-start_at)
      FROM target WHERE id=:'visit'::uuid AND location_id=:'loc'::uuid AND status='confirmed' RETURNING id;`);
    expect(shifted).toBe(appointment.id);
    // Independent ledger, grouped by the payment method of the visit, in integer grosze.
    const totals = new Map<string, number>();
    for (const row of sql(`SELECT a.payment_method, sum(a.price_grosze-a.discount_grosze +
      coalesce((SELECT sum(s.quantity*s.unit_price_grosze) FROM product_sale s WHERE s.appointment_id=a.id),0))
      FROM appointment a WHERE a.location_id=:'loc'::uuid AND a.paid_at IS NOT NULL
      AND (a.start_at AT TIME ZONE 'Europe/Warsaw')::date=:'day'::date GROUP BY a.payment_method;`).split(
      '\n',
    )) {
      const [method, total] = row.split('|');
      totals.set(method!, Number(total));
    }
    expect([...totals.keys()].sort()).toEqual(['blik', 'card', 'cash']);
    await owner.goto('/pl/app/calendar?date=' + tillDate);
    const till = owner.getByTestId('till');
    const sum = () => [...totals.values()].reduce((a, b) => a + b, 0);
    await expect(till.locator('strong').first()).toHaveText('Kasa dnia: ' + money(sum()));
    await day.getByRole('button', { name: new RegExp(clientName) }).click();
    const card = owner.getByRole('dialog');
    await card.getByRole('button', { name: 'Przyszedł', exact: true }).click();
    await card.getByRole('button', { name: 'Wydaj i dolicz — ' + product }).click();
    await expect(card.getByTestId('visit-to-hand')).toContainText('Wydano');
    await card
      .getByRole('group', { name: 'Sposób płatności' })
      .getByRole('button', { name: 'Gotówka' })
      .click();
    await card.getByRole('button', { name: 'Opłacono', exact: true }).click();
    await expect(card.getByTestId('paid-chip')).toHaveText('✓ Opłacono · Gotówka');
    await owner.keyboard.press('Escape');
    // The visit was moved to another day: as if the client had paid on that day.
    setPaymentOnVisitDay(appointment.id);
    await owner.reload();
    totals.set('cash', totals.get('cash')! + 12000 + 3995);
    await expect(till.locator('strong').first()).toHaveText('Kasa dnia: ' + money(sum()));
    for (const [method, label] of [
      ['cash', 'Gotówka'],
      ['card', 'Karta'],
      ['blik', 'BLIK'],
    ] as const) {
      await expect(till).toContainText(label + ' ' + money(totals.get(method)!));
    }
    await till.getByRole('button', { name: 'Zamknij kasę' }).click();
    const close = owner.getByTestId('till-close-form');
    await close.getByLabel(/Gotówka w kasie/).fill((totals.get('cash')! / 100).toFixed(2));
    await close.getByRole('button', { name: 'Zapisz' }).click();
    await expect(till.getByTestId('till-diff')).toHaveText('zgadza się');
    await client.reload();
    await expect(client.getByTestId('visit-products').getByRole('listitem')).toContainText(
      'Odebrane',
    );
  } finally {
    try {
      await expect(
        await owner.request.patch(base, {
          headers,
          data: { version: 1, onlineBookingEnabled: false },
        }),
      ).toBeOK();
    } finally {
      await owner.close();
    }
  }
});
