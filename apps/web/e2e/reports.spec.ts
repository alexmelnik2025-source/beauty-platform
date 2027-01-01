import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { openBusinessMenu, serveApp } from './mobile-app';

/**
 * "Raporty" in the cabinet (task 14): the owner sees revenue, the average ticket, visits that
 * took place, no-shows, clients and the split by specialist, service and day for a period.
 * Screenshots 74 (computer) and 74b (phone) go to e2e/screenshots.
 * "Pobierz CSV" downloads every visit of the period for the accountant (task 30).
 * The same report in the business app for iPhone and Android (task 15; its web preview): 75.
 * "Obłożenie" — how busy each specialist was against their schedule (task 141): 74d, app 75c.
 * Revenue for one hour of working time, for the salon and each specialist (task 299): 74d, 75c.
 * "Oceny klientów" — the reviews of the period by stars and specialist (task 213): 74e, app 75d.
 * The same by service — "Według usług" (task 421): 421, app 421-a.
 * "Najlepsi klienci" — the clients who brought the most, names only (task 215): 74f, app 75f.
 * "Godziny szczytu" — when visits start, by weekday and hour (task 216): 74g, app 75g.
 * A top client's name opens their card (task 217): 74h, app 75h.
 * "Kolejna wizyta" — clients of the period who booked again, by specialist (task 218): 74i, app 75i.
 * Cancellations by specialist and service, no-show share (task 219): 74j, app 75.
 * "Pobierz CSV" in the business app — the accountant's file of the period (task 220): 75j.
 * "Nowi klienci — wrócili" — new clients who came again or booked (task 246): 246, app 246-a.
 * "Co ile dni wracają klienci" — days between visits in a row (task 247): 247, app 247-a.
 * "Pokaż nowych klientów" — from the report to the new clients in "Klienci" (task 249): 249, 249-a.
 * "Prowizje" — each specialist's commission, set by the owner (task 374): 374, app 375.
 * "CSV wypłat" — commission, tips and the total by specialist for the accountant (task 392, app 393).
 * "Tydzień" in the business app — the week at a glance, a tap opens the day (task 214): 75e.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `reports-owner-${run}@example.com`;
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/screenshots/${name}.png` });

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

/** Visits can't be booked in the past: book for tomorrow and move two days back in the database. */
function moveToThePast(appointmentId: string) {
  const url = (process.env.DATABASE_URL ?? '').replace(/\?.*$/, '');
  execFileSync('psql', [
    url,
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `UPDATE appointment SET start_at = start_at - interval '2 days', end_at = end_at - interval '2 days', blocked_until = blocked_until - interval '2 days' WHERE id = '${appointmentId}'`,
  ]);
}

/** Task 213: a client's review of a visit, written straight into the database. */
function review(appointmentId: string, rating: number) {
  const url = (process.env.DATABASE_URL ?? '').replace(/\?.*$/, '');
  execFileSync('psql', [
    url,
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `INSERT INTO visit_review (id, appointment_id, location_id, staff_id, rating, updated_at) SELECT gen_random_uuid(), id, location_id, staff_id, ${rating}, now() FROM appointment WHERE id = '${appointmentId}'`,
  ]);
}

async function verifiedUser(api: APIRequestContext, email: string, name: string) {
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, name },
    }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  expect(token, 'verification link').toBeTruthy();
  await json(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  );
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  return { Authorization: `Bearer ${login.accessToken}` };
}

async function signIn(page: Page, email: string) {
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/pl\/app\/calendar/);
}

/**
 * A commission counts from the month it is set in. Yesterday's visits are last month's on the 1st,
 * so the rate just saved is dated back to their month; on any other day this changes nothing.
 */
function rateSinceTheVisits(staffId: string) {
  execFileSync('psql', [
    (process.env.DATABASE_URL ?? '').replace(/\?.*$/, ''),
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `UPDATE payroll.staff_rate_step SET from_month = to_char((now() AT TIME ZONE 'Europe/Warsaw') - interval '1 day', 'YYYY-MM') WHERE staff_id = '${staffId}' AND from_month = to_char(now() AT TIME ZONE 'Europe/Warsaw', 'YYYY-MM')`,
  ]);
}

test('the owner opens "Raporty": revenue, visits, clients, specialists, services, days', async ({
  browser,
  request,
}) => {
  const owner = await verifiedUser(request, OWNER, 'Aleksander Owner');
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', { headers: owner, data: { name: 'GESTALT' } }),
  );
  const location = await json<{ id: string }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: 'Gestalt Barbershop',
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
  const services: string[] = [];
  for (const [name, priceGrosze] of [
    ['Strzyżenie męskie', 9000],
    ['Broda', 6000],
  ] as const) {
    services.push(
      (
        await json<{ id: string }>(
          await request.post(`${base}/services`, {
            headers: owner,
            data: { name, durationMinutes: 45, priceGrosze, bufferMinutes: 0 },
          }),
        )
      ).id,
    );
  }
  const staff: string[] = [];
  for (const displayName of ['Ilian', 'Marek']) {
    staff.push(
      (
        await json<{ id: string }>(
          await request.post(`${base}/staff`, {
            headers: owner,
            data: { displayName, serviceIds: services },
          }),
        )
      ).id,
    );
  }
  // Both work 08:00–20:00 every day, so "Obłożenie" has working hours to compare with (task 141).
  for (const id of staff) {
    await json(
      await request.put(`${base}/staff/${id}/working-hours`, {
        headers: owner,
        data: {
          days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
            weekday,
            intervals: [{ start: '08:00', end: '20:00' }],
          })),
        },
      }),
    );
  }

  // Yesterday: Ilian — haircut (paid) and beard (paid), Marek — haircut (paid), one no-show.
  const tomorrow = new Date(Date.now() + 86_400_000);
  // Reviews (task 213): Ilian 5 and 4 stars, Marek 5.
  const visits = [
    { staff: 0, service: 0, email: 'jan', outcome: 'paid', rating: 5 },
    { staff: 0, service: 1, email: 'jan', outcome: 'paid', rating: 4 },
    { staff: 1, service: 0, email: 'piotr', outcome: 'paid', rating: 5 },
    { staff: 1, service: 1, email: 'adam', outcome: 'no_show', rating: 0 },
  ] as const;
  for (const [i, v] of visits.entries()) {
    const start = new Date(
      Date.UTC(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth(), tomorrow.getUTCDate(), 8 + i),
    );
    const booked = await json<{ id: string; version: number }>(
      await request.post(`${base}/appointments`, {
        headers: owner,
        data: {
          serviceId: services[v.service],
          staffId: staff[v.staff],
          start: start.toISOString(),
          allowOutsideHours: true,
          customer: {
            name: v.email[0]!.toUpperCase() + v.email.slice(1),
            phone: `+4860000010${['jan', 'piotr', 'adam'].indexOf(v.email)}`,
            email: `${v.email}-${run}@example.com`,
          },
        },
      }),
    );
    moveToThePast(booked.id);
    if (v.rating) review(booked.id, v.rating);
    const marked = await json<{ version: number }>(
      await request.post(`${base}/appointments/${booked.id}/status`, {
        headers: owner,
        data: {
          version: booked.version,
          status: v.outcome === 'paid' ? 'completed' : 'no_show',
        },
      }),
    );
    if (v.outcome === 'paid') {
      await json(
        await request.post(`${base}/appointments/${booked.id}/payment`, {
          headers: owner,
          data: { version: marked.version, paid: true },
        }),
      );
    }
  }

  // Three days ago Piotr cancelled a visit at Marek himself (task 219).
  const cancelled = await json<{ id: string }>(
    await request.post(`${base}/appointments`, {
      headers: owner,
      data: {
        serviceId: services[0],
        staffId: staff[1],
        start: new Date(
          Date.UTC(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth(), tomorrow.getUTCDate(), 16),
        ).toISOString(),
        allowOutsideHours: true,
        customer: { name: 'Piotr', phone: '+48600000101', email: `piotr-${run}@example.com` },
      },
    }),
  );
  execFileSync('psql', [
    (process.env.DATABASE_URL ?? '').replace(/\?.*$/, ''),
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `UPDATE appointment SET start_at = start_at - interval '4 days', end_at = end_at - interval '4 days', blocked_until = blocked_until - interval '4 days', status = 'cancelled', cancelled_at = now(), cancelled_by = 'customer' WHERE id = '${cancelled.id}'`,
  ]);

  // Jan has already booked his next visit (in two days, after the period): "Kolejna wizyta"
  // (task 218). Not tomorrow: between 23:00 and 24:00 UTC tomorrow (UTC) is already today in
  // Warsaw, and the visit would count in today's "Obłożenie".
  await json(
    await request.post(`${base}/appointments`, {
      headers: owner,
      data: {
        serviceId: services[0],
        staffId: staff[1],
        start: new Date(
          Date.UTC(
            tomorrow.getUTCFullYear(),
            tomorrow.getUTCMonth(),
            tomorrow.getUTCDate() + 1,
            14,
          ),
        ).toISOString(),
        allowOutsideHours: true,
        customer: { name: 'Jan', phone: '+48600000100', email: `jan-${run}@example.com` },
      },
    }),
  );

  // Task 247: Piotr also came 40 days ago (before the period) at Marek — a return after 39 days.
  const earlier = await json<{ id: string }>(
    await request.post(`${base}/appointments`, {
      headers: owner,
      data: {
        serviceId: services[0],
        staffId: staff[1],
        start: new Date(
          Date.UTC(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth(), tomorrow.getUTCDate(), 18),
        ).toISOString(),
        allowOutsideHours: true,
        customer: { name: 'Piotr', phone: '+48600000101', email: `piotr-${run}@example.com` },
      },
    }),
  );
  execFileSync('psql', [
    (process.env.DATABASE_URL ?? '').replace(/\?.*$/, ''),
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `UPDATE appointment SET start_at = start_at - interval '41 days', end_at = end_at - interval '41 days', blocked_until = blocked_until - interval '41 days', status = 'completed' WHERE id = '${earlier.id}'`,
  ]);

  // Task 244: Jan agreed to the salon's messages (as the booking checkbox does); Piotr did not.
  execFileSync('psql', [
    (process.env.DATABASE_URL ?? '').replace(/\?.*$/, ''),
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `INSERT INTO consent_record (id, customer_id, type, version, granted) SELECT gen_random_uuid(), id, 'marketing', 'e2e', true FROM customer WHERE email = 'jan-${run}@example.com'`,
  ]);

  const context = await browser.newContext({ viewport: DESKTOP, locale: 'pl-PL' });
  const page = await context.newPage();
  await signIn(page, OWNER);
  await page.getByRole('link', { name: 'Raporty' }).click();
  await page.waitForURL(/\/pl\/app\/reports$/);
  await expect(page.getByRole('heading', { name: 'Raporty' })).toBeVisible();
  // "Last 30 days" always holds yesterday (this month does not on the 1st).
  await page.getByRole('button', { name: 'Ostatnie 30 dni' }).click();
  const totals = page.getByTestId('report-totals');
  await expect(totals.getByText('opłacone wizyty: 3')).toBeVisible();
  await expect(totals.getByText(/240,00\s*zł/)).toBeVisible();
  await expect(totals.getByText(/80,00\s*zł/)).toBeVisible();
  await expect(totals.getByText('nowi: 1')).toBeVisible();
  const byStaff = page.getByRole('table').first();
  await expect(byStaff.getByRole('row').nth(1)).toContainText('Ilian');
  await expect(byStaff.getByRole('row').nth(1)).toContainText(/150,00\s*zł/);
  await expect(byStaff.getByRole('row').nth(2)).toContainText('Marek');
  // Marek: Adam did not come (1 of 2 visits, 50%), Piotr cancelled one himself (task 219).
  await expect(byStaff.getByRole('columnheader', { name: 'Odwołane' })).toBeVisible();
  await expect(byStaff.getByRole('row').nth(2)).toContainText('1 (50%)');
  await expect(byStaff.getByRole('row').nth(2)).toContainText('klient: 1 · salon: 0');
  await expect(byStaff.getByRole('row').nth(1)).not.toContainText('klient:');
  await expect(page.getByRole('heading', { name: 'Dzień po dniu', exact: true })).toBeVisible();
  // Monday to Sunday, and the days before the period to compare with (task 31).
  await expect(page.getByRole('heading', { name: 'Dni tygodnia' })).toBeVisible();
  await expect(page.getByText(/w porównaniu z tyloma samymi dniami wcześniej/)).toBeVisible();
  await shot(page, '74-owner-reports');
  await byStaff.scrollIntoViewIfNeeded();
  await shot(page, '74j-owner-reports-cancellations');
  await page.getByRole('heading', { name: 'Dni tygodnia' }).scrollIntoViewIfNeeded();
  await shot(page, '74c-owner-reports-weekdays');
  // "Obłożenie": 1.5 h of visits out of 30 days × 12 h for each specialist (task 141).
  const occupancy = page.getByTestId('report-occupancy');
  await occupancy.scrollIntoViewIfNeeded();
  await expect(occupancy.getByRole('heading', { name: /^Obłożenie: \d+%$/ })).toBeVisible();
  await expect(occupancy.getByRole('listitem').filter({ hasText: 'Ilian' })).toContainText(
    'zajęte 1,5 z 360 godz.',
  );
  await expect(occupancy.getByRole('listitem').filter({ hasText: 'Marek' })).toContainText(
    'zajęte 1,5 z 360 godz.',
  );
  // Task 299: Ilian brought 150 zł for 360 working hours — 0,42 zł an hour; the salon 240 zł for 720.
  await expect(occupancy.getByRole('listitem').filter({ hasText: 'Ilian' })).toContainText(
    /0,42\s*zł na godzinę pracy/,
  );
  await expect(occupancy.getByTestId('report-occupancy-per-hour-total')).toHaveText(
    /^0,33\s*zł na godzinę pracy$/,
  );
  await shot(page, '74d-owner-reports-occupancy');
  // "Oceny klientów": 3 reviews, ★ 4,7; Marek 5,0 first, then Ilian 4,5 (task 213).
  const ratings = page.getByTestId('report-ratings');
  await ratings.scrollIntoViewIfNeeded();
  await expect(ratings.getByRole('heading', { name: 'Oceny klientów: ★ 4,7' })).toBeVisible();
  await expect(ratings.getByText('opinie: 3', { exact: true })).toBeVisible();
  await expect(ratings.getByRole('meter', { name: '5 ★' })).toHaveAttribute('aria-valuenow', '2');
  await expect(ratings.getByRole('listitem').filter({ hasText: 'Marek' })).toContainText(
    '5,0 ★ · opinie: 1',
  );
  await expect(ratings.getByRole('listitem').filter({ hasText: 'Ilian' })).toContainText(
    '4,5 ★ · opinie: 2',
  );
  await shot(page, '74e-owner-reports-ratings');
  // Task 421: "Według usług" — the haircuts 5,0 (2), the beard 4,0 (1).
  const byService = ratings.getByRole('list', { name: 'Według usług' });
  await expect(byService.getByRole('listitem')).toHaveText([
    /Strzyżenie męskie.*5,0 ★ · opinie: 2/,
    /Broda.*4,0 ★ · opinie: 1/,
  ]);
  await byService.scrollIntoViewIfNeeded();
  await shot(page, '421-owner-reports-service-ratings');
  // "Kolejna wizyta": Jan (last came to Ilian) has booked again, Piotr (Marek) not yet (task 218).
  const rebooking = page.getByTestId('report-rebooking');
  await rebooking.scrollIntoViewIfNeeded();
  await expect(rebooking.getByRole('heading', { name: 'Kolejna wizyta: 50%' })).toBeVisible();
  await expect(rebooking.getByText('zapisanych: 1 z 2', { exact: true })).toBeVisible();
  await expect(rebooking.getByRole('meter', { name: 'Ilian' })).toHaveAttribute(
    'aria-valuenow',
    '100',
  );
  await expect(rebooking.getByRole('meter', { name: 'Marek' })).toHaveAttribute(
    'aria-valuenow',
    '0',
  );
  await expect(rebooking).not.toContainText('Jan');
  await shot(page, '74i-owner-reports-rebooking');
  // "Zgody na wiadomości": Jan agreed, Piotr did not — 1 of 2, new in the period (task 244).
  const marketing = page.getByTestId('report-marketing');
  await marketing.scrollIntoViewIfNeeded();
  await expect(marketing.getByRole('heading', { name: 'Zgody na wiadomości: 50%' })).toBeVisible();
  await expect(marketing.getByRole('meter')).toHaveAttribute('aria-valuenow', '50');
  await expect(marketing).toContainText('zgoda: 1 z 2 · nowe w tym okresie: 1');
  await expect(marketing).not.toContainText('Jan');
  await shot(page, '244-owner-reports-marketing');
  // "Nowi klienci — wrócili": only Jan is new (Piotr came before); he has his next visit booked
  // (task 246).
  const newcomers = page.getByTestId('report-newcomers');
  await newcomers.scrollIntoViewIfNeeded();
  await expect(
    newcomers.getByRole('heading', { name: 'Nowi klienci — wrócili: 100%' }),
  ).toBeVisible();
  await expect(newcomers).toContainText('nowi: 1 · wrócili: 0 · mają wizytę: 1');
  await expect(newcomers).not.toContainText('Jan');
  await shot(page, '246-owner-reports-newcomers');
  // "Co ile dni wracają klienci": Piotr came back after 39 days (task 247).
  const interval = page.getByTestId('report-return-interval');
  await interval.scrollIntoViewIfNeeded();
  await expect(interval.getByRole('heading', { name: 'Co ile dni wracają klienci' })).toBeVisible();
  await expect(interval).toContainText('zwykle co 39 dni · średnio 39 · powroty: 1');
  await expect(interval).not.toContainText('Piotr');
  await shot(page, '247-owner-reports-return-interval');
  // "Najlepsi klienci": Jan 150 zł (2 visits), then Piotr 90 zł; Adam did not come (task 215).
  const top = page.getByTestId('report-top-clients');
  await top.scrollIntoViewIfNeeded();
  await expect(top.getByRole('row').nth(1)).toContainText('Jan');
  await expect(top.getByRole('row').nth(1)).toContainText(/150,00\s*zł/);
  await expect(top.getByRole('row').nth(2)).toContainText('Piotr');
  await expect(top.getByRole('row')).toHaveCount(3);
  await expect(top).not.toContainText('@');
  await shot(page, '74f-owner-reports-top-clients');
  // "Godziny szczytu": the visits start at 09:00, 10:00, 11:00 and 12:00 Warsaw time (task 216).
  const busy = page.getByTestId('report-busy-hours');
  await busy.scrollIntoViewIfNeeded();
  await expect(busy.getByRole('heading', { name: 'Godziny szczytu' })).toBeVisible();
  for (const h of ['09', '10', '11', '12']) {
    await expect(busy.locator(`td[title*=" ${h}:00 · wizyty: 1"]`)).toHaveText('1');
  }
  await shot(page, '74g-owner-reports-busy-hours');

  // "Prowizje" (task 374): the owner sets Ilian's commission; the report counts it from the
  // revenue of his paid visits (150 zł × 40% = 60 zł). Marek has none. Owner 08.12.2026: the
  // section holds only the percents (services and products); the amounts are in the payouts.
  const commissions = page.getByTestId('report-commissions');
  await commissions.scrollIntoViewIfNeeded();
  const list = commissions.getByTestId('commission-list');
  await expect(list.getByRole('listitem')).toHaveCount(2);
  const ilian = list.getByRole('listitem').filter({ hasText: 'Ilian' });
  const ilianServices = ilian.getByRole('textbox', { name: 'Ilian Usługi' });
  await ilianServices.fill('42,55');
  await ilian.getByRole('button', { name: 'Zapisz' }).click();
  // Task 666: the error is under Ilian's field (red frame, "!"), not above the list.
  await expect(ilian.getByText(/najwyżej jedno miejsce po przecinku/)).toBeVisible();
  await expect(ilianServices).toHaveAttribute('aria-invalid', 'true');
  await shot(page, '666-commission-field-error');
  await ilianServices.fill('40');
  await expect(commissions.getByText(/najwyżej jedno miejsce po przecinku/)).toHaveCount(0);
  // Task 750 (owner's rule: errors where the action is): a refused "Zapisz" is said under
  // Ilian's row, not above the list.
  await page.route('**/commissions/*', (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        })
      : route.fallback(),
  );
  const saveIlian = ilian.getByRole('button', { name: 'Zapisz' });
  await saveIlian.click();
  await expect(ilian.locator('.field-error')).toHaveText('Zbyt wiele prób. Odczekaj chwilę.');
  await expect(saveIlian).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(commissions.locator('.alert')).toHaveCount(0);
  await expect(ilianServices).toHaveValue('40');
  await shot(page, '750-commission-save-error');
  await page.unrouteAll({ behavior: 'wait' });
  await saveIlian.click();
  await expect(ilian.getByRole('status')).toHaveText('Zapisano.');
  await expect(ilian.locator('.field-error')).toHaveCount(0);
  await expect(commissions.getByRole('table')).toHaveCount(0);
  rateSinceTheVisits(staff[0]!);
  await page.getByRole('button', { name: 'Ten miesiąc' }).click();
  await page.getByRole('button', { name: 'Ostatnie 30 dni' }).click();
  await expect(totals.getByText('opłacone wizyty: 3')).toBeVisible();
  const payouts = page.getByTestId('report-payouts');
  const ilianPayout = payouts.getByRole('listitem').filter({ hasText: 'Ilian' });
  await expect(ilianPayout).toContainText(/prowizja 40% = 60,00\s*zł/);
  await shot(page, '374-owner-reports-commissions');

  // Task 793 (owner's rule: errors where the action is): a refused CSV file is said right under the
  // buttons at the top, with the pressed one described by it — not in the report below.
  const payoutCsvUrl = (url: URL) => url.pathname.endsWith('/reports/payout-csv');
  await page.route(payoutCsvUrl, (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } }),
  );
  const payoutButton = page.getByRole('button', { name: 'CSV wypłat' });
  await payoutButton.click();
  await expect(page.locator('#report-csv-error')).toHaveText('Zbyt wiele prób. Odczekaj chwilę.');
  await expect(payoutButton).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(page.getByRole('button', { name: 'Pobierz CSV' })).not.toHaveAttribute(
    'aria-describedby',
    /.+/,
  );
  await expect(page.locator('.alert', { hasText: 'Zbyt wiele prób' })).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, '793-report-csv-error');
  await page.unroute(payoutCsvUrl);

  // "CSV wypłat" (task 392): what each specialist earned in the period, for the accountant.
  const [payoutCsv] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'CSV wypłat' }).click(),
  ]);
  expect(payoutCsv.suggestedFilename()).toMatch(/^payout-.+\.csv$/);
  await expect(page.locator('#report-csv-error')).toHaveCount(0);
  const payoutFile = readFileSync((await payoutCsv.path())!, 'utf8');
  // Owner 08.12.2026: the products sold at the visits and the commission on them (0 until set).
  expect(payoutFile).toContain(
    'Specjalista;Odbyte wizyty;Opłacone wizyty;Przychód;Prowizja %;Prowizja;Produkty;Prowizja od produktów %;Prowizja od produktów;Napiwki;Do wypłaty',
  );
  expect(payoutFile).toContain('Ilian;2;2;150,00;40;60,00;0,00;0;0,00;0,00;60,00');
  expect(payoutFile).toContain('Marek;1;1;90,00;;;0,00;0;0,00;0,00;0,00');
  expect(payoutFile).toContain('Razem;3;3;240,00;;60,00;0,00;;0,00;0,00;60,00');

  // "Pobierz CSV": every visit of the period for the accountant, no client contacts (task 30).
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Pobierz CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^visits-.+\.csv$/);
  const file = readFileSync((await download.path())!, 'utf8');
  expect(file).toContain('Data;Godzina;Specjalista;Usługa;Klient;Status');
  expect(file).toContain(';Ilian;Strzyżenie męskie;Jan;Odbyła się;Salon;90,00;0,00;90,00;tak');
  expect(file).toContain(';Marek;Broda;Adam;Nie przyszedł;');
  expect(file).not.toContain('@example.com');

  // "Drukuj" (task 225): as it comes out of the printer — only the report, with the salon's
  // name and the period; the buttons and the period switch stay on the screen.
  await expect(page.getByRole('button', { name: 'Drukuj', exact: true })).toBeEnabled();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByTestId('report-print-title')).toBeVisible();
  await expect(page.getByTestId('report-print-title')).toContainText('Raporty · ');
  await expect(page.getByRole('button', { name: 'Pobierz CSV' })).toBeHidden();
  await expect(page.getByRole('group', { name: 'Okres' })).toBeHidden();
  await expect(totals).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/225-report-printed.png', fullPage: true });
  await page.emulateMedia({ media: 'screen' });
  await expect(page.getByTestId('report-print-title')).toBeHidden();

  await page.setViewportSize(PHONE);
  await page.getByRole('button', { name: 'Ten miesiąc' }).click();
  await page.getByRole('button', { name: 'Własny okres' }).click();
  await expect(page.getByLabel('Od', { exact: true })).toBeVisible();
  // Task 715: a wrong own period is said under the date it is about, and the figures of the
  // previous period are not shown meanwhile.
  // (by place, not by label: the error under a date is inside its label.)
  const from = page.locator('.row.print-hide input[type="date"]').first();
  const to = page.locator('.row.print-hide input[type="date"]').last();
  await from.fill('2026-03-10');
  await to.fill('2026-03-01');
  await expect(to).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#report-to-error')).toHaveText(
    'Sprawdź daty: „Od” nie później niż „Do”, najwyżej 366 dni.',
  );
  await expect(from).not.toHaveAttribute('aria-invalid', 'true');
  await expect(totals).toBeHidden();
  await shot(page, '715-report-dates-error');
  await from.fill('');
  await expect(from).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#report-from-error')).toHaveText('Uzupełnij to pole.');
  await expect(page.locator('#report-to-error')).toBeHidden();
  await to.fill('2026-03-31');
  await from.fill('2026-03-01');
  await expect(page.locator('#report-from-error, #report-to-error')).toHaveCount(0);
  await expect(totals).toBeVisible();
  await page.getByRole('button', { name: 'Ostatnie 30 dni' }).click();
  await expect(totals.getByText('opłacone wizyty: 3')).toBeVisible();
  await shot(page, '74b-owner-reports-phone');
  // A top client's name opens their card in "Klienci" (task 217).
  await page.getByTestId('report-top-clients').getByRole('link', { name: 'Jan' }).click();
  await page.waitForURL(/\/pl\/app\/clients\?open=/);
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Jan' })).toBeVisible();
  await shot(page, '74h-owner-reports-client-card');
  // "Pokaż nowych klientów" opens "Klienci" with "Nowi (30 dni)" on: only Jan (task 249).
  await page.goto('/pl/app/reports');
  await page.getByRole('button', { name: 'Ostatnie 30 dni' }).click();
  await page.getByRole('link', { name: 'Pokaż nowych klientów' }).click();
  await page.waitForURL(/\/pl\/app\/clients\?new=1/);
  await expect(page.getByRole('button', { name: /Nowi \(30 dni\)/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('.list .list-row')).toHaveCount(1);
  await expect(page.locator('.list .list-row').first()).toContainText('Jan');
  await shot(page, '249-owner-report-to-new-clients');
  await context.close();

  // ── Business app (web preview of apps/mobile-business): "Raporty" next to the calendar ──
  const businessApp = await serveApp('mobile-business');
  try {
    const app = await (
      await browser.newContext({ viewport: PHONE, locale: 'pl-PL', isMobile: true })
    ).newPage();
    await app.goto(businessApp.url);
    await app.getByLabel('E-mail lub telefon').fill(OWNER);
    await app.getByRole('button', { name: 'Wyślij kod' }).click();
    const mail = await waitForEmail(OWNER, /Kod logowania do aplikacji salonu/);
    await app.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
    await app.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(app.getByRole('button', { name: 'Dziś', exact: true })).toBeVisible();
    await openBusinessMenu(app, 'Raporty');
    await expect(app.getByRole('heading', { name: 'Raporty' })).toBeVisible();
    await app.getByRole('button', { name: 'Własny', exact: true }).click();
    await app.getByRole('button', { name: 'Ostatnie 30 dni' }).click();
    await expect(
      app
        .getByTestId('report-summary')
        .getByText(/240,00\s*zł/)
        .first(),
    ).toBeVisible();
    await shot(app, '75-business-app-reports');
    await app.getByTestId('report-open-services').click();
    await expect(app.getByText('opłacone wizyty: 3')).toBeVisible();
    await expect(app.getByText(/240,00\s*zł/).first()).toBeVisible();
    // Monday to Sunday in the app too (task 32).
    await app.getByText('Dni tygodnia').scrollIntoViewIfNeeded();
    await expect(app.getByText('poniedziałek', { exact: true })).toBeVisible();
    await shot(app, '75b-business-app-reports-weekdays');
    // "Dzień po dniu" in the app too (task 356): every day of the month, the paid ones with zł.
    const days = app.getByTestId('report-days');
    await days.getByText('Dzień po dniu').scrollIntoViewIfNeeded();
    await days.getByRole('button', { name: 'Pokaż wszystkie' }).click();
    await expect(days.getByText(/\d+,\d{2}\s*zł/).first()).toBeVisible();
    await shot(app, '356-business-app-reports-days');
    // "Obłożenie" in the app too (task 141).
    await app.getByText(/^Obłożenie: \d+%$/).scrollIntoViewIfNeeded();
    await expect(app.getByText('zajęte 1,5 z 360 godz.').first()).toBeVisible();
    await expect(app.getByTestId('report-occupancy-per-hour')).toHaveText(
      /^0,33\s*zł na godzinę pracy$/,
    );
    await shot(app, '75c-business-app-reports-occupancy');
    // "Godziny szczytu" in the app: the three busiest hours (task 216).
    await app.getByText('Godziny szczytu').scrollIntoViewIfNeeded();
    await expect(app.getByTestId('report-busy-hours')).toContainText('09:00');
    await shot(app, '75g-business-app-reports-busy-hours');
    await app.getByRole('button', { name: '‹ Raporty', exact: true }).click();
    await app.getByTestId('report-open-files').click();
    // "Pobierz CSV" in the app: the same file for the accountant, no client contacts (task 220).
    const [appCsv] = await Promise.all([
      app.waitForEvent('download'),
      app.getByRole('button', { name: 'Pobierz CSV' }).click(),
    ]);
    expect(appCsv.suggestedFilename()).toMatch(/^visits-.+\.csv$/);
    const appFile = readFileSync((await appCsv.path())!, 'utf8');
    expect(appFile.charCodeAt(0)).toBe(0xfeff);
    expect(appFile).toContain(';Ilian;Strzyżenie męskie;Jan;Odbyła się;Salon;90,00;0,00;90,00;tak');
    expect(appFile).not.toContain('@example.com');
    await app.getByRole('button', { name: 'Pobierz CSV' }).scrollIntoViewIfNeeded();
    await shot(app, '75j-business-app-reports-csv');
    // "Prowizje" in the app too (task 375): Ilian's 40% from the cabinet; the owner gives Marek
    // 25% here (90 zł × 25% = 22,50 zł), the report is read again with both.
    await app.getByRole('button', { name: '‹ Raporty', exact: true }).click();
    await app.getByTestId('report-open-team').click();
    const commissions = app.getByTestId('report-commissions');
    const payouts = app.getByTestId(/^report-payout-/);
    const ilian = payouts.filter({ hasText: 'Ilian' });
    const marek = payouts.filter({ hasText: 'Marek' });
    await expect(ilian.getByText('Ilian', { exact: true })).toBeVisible();
    await expect(ilian.getByText(/150,00\s*zł/)).toBeVisible();
    await ilian.getByRole('button').click();
    await expect(ilian).toContainText(/40% = 60,00\s*zł/);
    await commissions.getByRole('button', { name: 'Ustaw prowizje' }).click();
    await expect(app.getByLabel('Usługi % — Ilian')).toHaveValue('40');
    await app.getByLabel('Usługi % — Marek').fill('25');
    await app.getByRole('button', { name: 'Zapisz prowizję — Marek' }).click();
    await expect(commissions.getByText('Zapisano.')).toBeVisible();
    rateSinceTheVisits(staff[1]!);
    await app.getByRole('button', { name: '‹ Raporty', exact: true }).click();
    await app.getByRole('button', { name: 'Miesiąc', exact: true }).click();
    await app.getByRole('button', { name: 'Własny', exact: true }).click();
    await app.getByRole('button', { name: 'Ostatnie 30 dni' }).click();
    await app.getByTestId('report-open-team').click();
    await marek.getByRole('button').click();
    await expect(marek.getByText('odwołane: 1 (klient: 1 · salon: 0)')).toBeVisible();
    await expect(marek).toContainText(/25% = 22,50\s*zł/);
    await expect(commissions).not.toContainText('zł');
    await shot(app, '375-business-app-reports-commissions');
    await app.getByRole('button', { name: '‹ Raporty', exact: true }).click();
    await app.getByTestId('report-open-files').click();
    // "CSV wypłat" in the app too (task 393): Marek's 25% is in the file now.
    const [appPayout] = await Promise.all([
      app.waitForEvent('download'),
      app.getByRole('button', { name: 'CSV wypłat' }).click(),
    ]);
    expect(appPayout.suggestedFilename()).toMatch(/^payout-.+\.csv$/);
    const appPayoutFile = readFileSync((await appPayout.path())!, 'utf8');
    // Owner 08.12.2026: with the products and the commission on them (0 until set).
    expect(appPayoutFile).toContain('Ilian;2;2;150,00;40;60,00;0,00;0;0,00;0,00;60,00');
    expect(appPayoutFile).toContain('Marek;1;1;90,00;25;22,50;0,00;0;0,00;0,00;22,50');
    await app.getByRole('button', { name: '‹ Raporty', exact: true }).click();
    await app.getByTestId('report-open-clients').click();
    // "Oceny klientów" in the app too (task 213).
    await app.getByText('Oceny klientów: ★ 4,7').scrollIntoViewIfNeeded();
    await expect(app.getByText('4,5 ★ · opinie: 2')).toBeVisible();
    await expect(app.getByText('5,0 ★ · opinie: 1')).toBeVisible();
    await shot(app, '75d-business-app-reports-ratings');
    // Task 421: by service in the app too.
    await app.getByText('Według usług').scrollIntoViewIfNeeded();
    await expect(app.getByText('5,0 ★ · opinie: 2')).toBeVisible();
    await expect(app.getByText('4,0 ★ · opinie: 1')).toBeVisible();
    await shot(app, '421-a-business-app-service-ratings');
    // "Kolejna wizyta" in the app too (task 218).
    await app.getByText('Kolejna wizyta: 50%').scrollIntoViewIfNeeded();
    await expect(app.getByTestId('report-rebooking')).toContainText('100% · 1/1');
    await expect(app.getByTestId('report-rebooking')).toContainText('0% · 0/1');
    await shot(app, '75i-business-app-reports-rebooking');
    // "Zgody na wiadomości" in the app too (task 244).
    await app.getByText('Zgody na wiadomości: 50%').scrollIntoViewIfNeeded();
    await expect(app.getByTestId('report-marketing')).toContainText(
      'zgoda: 1 z 2 · nowe w tym okresie: 1',
    );
    await shot(app, '244-a-business-app-reports-marketing');
    // "Nowi klienci — wrócili" in the app too (task 246).
    await app.getByText('Nowi klienci — wrócili: 100%').scrollIntoViewIfNeeded();
    await expect(app.getByTestId('report-newcomers')).toContainText(
      'nowi: 1 · wrócili: 0 · mają wizytę: 1',
    );
    await shot(app, '246-a-business-app-reports-newcomers');
    // "Pokaż nowych klientów" in the app: the client list with "Nowi (30 dni)" on (task 249).
    await app.getByRole('button', { name: 'Pokaż nowych klientów' }).click();
    await expect(app.getByRole('switch', { name: /Nowi \(30 dni\)/ })).toBeVisible();
    await expect(app.getByRole('button', { name: /^Karta klienta: / })).toHaveCount(1);
    await expect(app.getByRole('button', { name: /^Karta klienta: Jan/ })).toBeVisible();
    await shot(app, '249-a-business-app-report-to-new-clients');
    await app.getByRole('button', { name: '‹ Wróć' }).click();
    await expect(app.getByText('Nowi klienci — wrócili: 100%')).toBeVisible();
    // "Co ile dni wracają klienci" in the app too (task 247).
    await app.getByText('Co ile dni wracają klienci').scrollIntoViewIfNeeded();
    await expect(app.getByTestId('report-return-interval')).toContainText(
      'Zwykle (dni): 39 · średnia: 39 · powroty: 1',
    );
    await shot(app, '247-a-business-app-reports-return-interval');
    // "Najlepsi klienci" in the app too (task 215).
    await app.getByText('Najlepsi klienci').scrollIntoViewIfNeeded();
    await expect(app.getByTestId('report-top-clients')).toContainText('Jan');
    await expect(app.getByTestId('report-top-clients')).toContainText('Piotr');
    await shot(app, '75f-business-app-reports-top-clients');
    // Tapping a top client opens their card; "back" returns to the report (task 217).
    await app.getByRole('button', { name: /^Jan · 150,00/ }).click();
    await expect(app.getByRole('heading', { name: 'Jan' })).toBeVisible();
    await shot(app, '75h-business-app-reports-client-card');
    await app.getByRole('button', { name: '‹ Wróć' }).click();
    await expect(app.getByText('Najlepsi klienci')).toBeVisible();
    await app.getByRole('button', { name: '‹ Raporty', exact: true }).click();
    await app.getByRole('button', { name: '‹ Wróć' }).click();
    await app.getByRole('tab', { name: 'Kalendarz', exact: true }).click();
    await expect(app.getByRole('button', { name: 'Dziś', exact: true })).toBeVisible();

    // "Tydzień" (task 214): the visits' day shows 4 visits and both specialists at work.
    const visitDay = new Intl.DateTimeFormat('pl-PL', {
      timeZone: 'Europe/Warsaw',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(
      new Date(
        Date.UTC(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth(), tomorrow.getUTCDate(), 8) -
          2 * 86_400_000,
      ),
    );
    await app.getByRole('button', { name: 'Obłożenie' }).click();
    await expect(app.getByRole('heading', { name: 'Obłożenie' })).toBeVisible();
    await expect(app.getByText(/^Wizyty w tygodniu: \d+$/)).toBeVisible();
    const dayCard = app.getByRole('button', { name: new RegExp(`^${visitDay}( · dziś)?: `) });
    // On a Monday the visits' day is in the week before.
    if (!(await dayCard.isVisible())) {
      await app.getByRole('button', { name: 'Poprzedni tydzień' }).click();
    }
    await expect(dayCard).toBeVisible();
    await expect(dayCard).toHaveAccessibleName(/wizyty: 4/);
    await expect(dayCard.getByTestId(/^load-visits-/)).toHaveText('4');
    await expect(dayCard).toHaveAccessibleName(/pracują: 2/);
    await shot(app, '75e-business-app-week');
    await dayCard.click();
    await expect(app.getByRole('heading', { name: visitDay })).toBeVisible();
    await app.getByTestId('calendar-summary-action').click();
    await expect(app.getByTestId('day-summary-screen')).toBeVisible();
    await expect(app.getByRole('heading', { name: visitDay })).toBeVisible();
    await expect(app.getByTestId('day-top')).toContainText(/usług/);

    await app.getByTestId('day-summary-back').click();
    // Task 358: a day of "Dzień po dniu" opens in the calendar. Back to today first.
    await app.getByTestId('calendar-date').click();
    await app
      .getByTestId('calendar-sheet')
      .getByRole('button', { name: 'Dziś', exact: true })
      .click();
    const visitDayShort = new Intl.DateTimeFormat('pl-PL', {
      timeZone: 'UTC',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(
      new Date(
        Date.UTC(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth(), tomorrow.getUTCDate(), 12) -
          2 * 86_400_000,
      ),
    );
    await openBusinessMenu(app, 'Raporty');
    await app.getByRole('button', { name: 'Własny', exact: true }).click();
    await app.getByRole('button', { name: 'Ostatnie 30 dni' }).click();
    await app.getByTestId('report-open-services').click();
    await days.getByRole('button', { name: 'Pokaż wszystkie' }).click();
    const dayRow = days.getByRole('button', { name: new RegExp(`^${visitDayShort} · `) });
    await dayRow.scrollIntoViewIfNeeded();
    await expect(dayRow).toContainText('zł');
    await shot(app, '358-business-app-report-day');
    await dayRow.click();
    await expect(app.getByRole('heading', { name: visitDay })).toBeVisible();
    await app.getByTestId('calendar-summary-action').click();
    await expect(app.getByTestId('day-summary-screen')).toBeVisible();
    await expect(app.getByRole('heading', { name: visitDay })).toBeVisible();
    await expect(app.getByTestId('day-top')).toContainText(/usług/);
  } finally {
    businessApp.server.close();
  }
});
