import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { addDays, formatDay, todayIn } from '../lib/time';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

const services = [
  {
    name: 'Strzyżenie męskie',
    durationMinutes: 45,
    bufferMinutes: 15,
    priceGrosze: 9000,
    team: ['Kasia', 'Ola', 'Alex'],
    choose: 'Ola',
    assigned: 'Ola',
    price: /(^|\D)105\s*zł/,
    first: '09:00',
    last: '16:45',
    time: '09:00',
  },
  {
    name: 'Strzyżenie + broda',
    durationMinutes: 75,
    bufferMinutes: 15,
    priceGrosze: 14000,
    team: ['Kasia', 'Alex'],
    choose: 'Alex',
    assigned: 'Alex',
    price: /(^|\D)140\s*zł/,
    first: '09:00',
    last: '16:30',
    time: '16:30',
  },
  {
    name: 'Broda',
    durationMinutes: 30,
    bufferMinutes: 0,
    priceGrosze: 6000,
    team: ['Kasia', 'Ola'],
    choose: 'Dowolny specjalista',
    assigned: 'Kasia',
    price: /(^|\D)60\s*zł/,
    first: '09:00',
    last: '17:30',
    time: '09:00',
  },
];

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

async function register(api: APIRequestContext, email: string, password: string, name: string) {
  await expect(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password, name },
    }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await expect(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token) } }),
  ).toBeOK();
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password, clientType: 'mobile' },
    }),
  );
  return { Authorization: `Bearer ${login.accessToken}` };
}

async function openCalendar(page: Page, email: string, password: string, date: string) {
  await page.setExtraHTTPHeaders(freshAddress());
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Hasło').fill(password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(page).toHaveURL(/\/pl\/app\/calendar/);
  await page.goto(`/pl/app/calendar?date=${date}`);
}

async function createSalon(api: APIRequestContext, run: string) {
  const password = randomUUID();
  const ownerEmail = `fq-owner-${run}@example.com`;
  const olaEmail = `fq-ola-${run}@example.com`;
  const owner = await register(api, ownerEmail, password, 'FQ Owner');
  const ola = await register(api, olaEmail, password, 'Ola');
  const post = (url: string, data: object) => api.post(url, { headers: owner, data });
  const org = await json<{ id: string }>(await post('/v1/organizations', { name: 'FQ' }));
  const organization = `/v1/organizations/${org.id}`;
  const location = await json<{ id: string; slug: string }>(
    await post(organization + '/locations', {
      name: `FQ ${run}`,
      city: 'Warszawa',
      addressLine: 'Testowa 1',
      postalCode: '00-001',
      onlineBookingEnabled: true,
      bookingTerms: '# Regulamin\n\nRezerwacja jest bezpłatna.',
      privacyPolicy: '# Prywatność\n\nAdministratorem danych jest salon FQ.',
    }),
  );
  const base = `${organization}/locations/${location.id}`;
  const put = async (path: string, data: object) =>
    expect(await api.put(base + path, { headers: owner, data })).toBeOK();
  const ids = new Map<string, string>();
  for (const { name, durationMinutes, bufferMinutes, priceGrosze } of services) {
    ids.set(
      name,
      (
        await json<{ id: string }>(
          await post(base + '/services', { name, durationMinutes, bufferMinutes, priceGrosze }),
        )
      ).id,
    );
  }
  const day = addDays(todayIn('Europe/Warsaw'), 2);
  const weekday = new Date(day + 'T12:00:00Z').getUTCDay() || 7;
  const staffIds = new Map<string, string>();
  for (const name of ['Kasia', 'Ola', 'Alex']) {
    const serviceIds = services.filter((s) => s.team.includes(name)).map((s) => ids.get(s.name)!);
    const { id } = await json<{ id: string }>(
      await post(base + '/staff', { displayName: name, serviceIds }),
    );
    staffIds.set(name, id);
    await put(`/staff/${id}/working-hours`, {
      days: [
        {
          weekday,
          intervals: [
            { start: '09:00', end: '12:00' },
            { start: '13:00', end: '18:00' },
          ],
        },
      ],
    });
  }
  const haircut = `/services/${ids.get('Strzyżenie męskie')}`;
  await put(haircut + '/staff-prices', {
    prices: [{ staffId: staffIds.get('Ola'), priceGrosze: 10500 }],
  });
  await put(haircut + '/staff-durations', {
    durations: [{ staffId: staffIds.get('Ola'), durationMinutes: 60 }],
  });
  await expect(
    await post(base + '/products', {
      name: 'Pomada FQ',
      priceGrosze: 2500,
      stockQuantity: 3,
      inSalonShop: true,
    }),
  ).toBeOK();
  await expect(
    await post(organization + '/invitations', {
      email: olaEmail,
      role: 'staff',
      staffMemberId: staffIds.get('Ola'),
      locationIds: [location.id],
    }),
  ).toBeOK();
  const invite = await waitForEmail(olaEmail, /Zaproszenie/);
  const token = /\/invite\/(\S+)/.exec(invite.text)![1]!;
  await expect(await api.post(`/v1/invitations/${token}/accept`, { headers: ola })).toBeOK();
  return { base, owner, ownerEmail, olaEmail, password, slug: location.slug, day };
}

test('FQ: a product with every service, the specialist’s calendar and the salon’s day till', async ({
  browser,
  request,
  page,
}) => {
  const run = randomUUID();
  const salon = await createSalon(request, run);
  const visits: string[] = [];
  for (const [index, service] of services.entries()) {
    await test.step(`Book ${service.name} with ${service.choose} and reserve a product`, async () => {
      const context = await browser.newContext({
        locale: 'pl-PL',
        timezoneId: 'Europe/Warsaw',
        extraHTTPHeaders: freshAddress(),
      });
      try {
        const client = await context.newPage();
        await client.goto(`/pl/b/${salon.slug}`);
        const card = client
          .locator('.service-card')
          .filter({ has: client.getByText(service.name, { exact: true }) });
        await expect(card.locator('.c-meta')).toContainText(`${service.durationMinutes} min`);
        await card.locator('summary').click();
        await expect(card.locator('.service-team button')).toHaveCount(service.team.length);
        for (const name of service.team)
          await expect(card.getByTitle(name, { exact: true })).toBeVisible();
        if (service.choose === 'Ola')
          await expect(card.locator('.price-rows li').filter({ hasText: 'Ola' })).toContainText(
            /(^|\D)105\s*zł · 1g/,
          );
        await card.locator('.choice-list button').click();
        await client.getByRole('button', { name: new RegExp(service.choose) }).click();
        const days = client.locator('.day-strip');
        await days
          .getByRole('button', { name: formatDay(addDays(salon.day, 1), 'pl-PL'), exact: true })
          .click();
        await expect(client.getByText('Brak wolnych terminów tego dnia.')).toBeVisible();
        await days
          .getByRole('button', { name: formatDay(salon.day, 'pl-PL'), exact: true })
          .click();
        const times = client.locator('.times button');
        await expect(times.first()).toHaveText(service.first);
        await expect(times.last()).toHaveText(service.last);
        await expect(times.filter({ hasText: /^12:/ })).toHaveCount(0);
        await client.getByRole('button', { name: service.time, exact: true }).click();
        const summary = client.locator('.summary');
        await expect(summary).toContainText(service.assigned);
        await expect(summary).toContainText(service.price);
        const email = `fq-${index}-${run}@example.com`;
        await client.getByLabel('Imię i nazwisko').fill(`Klient FQ ${index}`);
        await client.getByLabel('Telefon').fill(`600 111 22${index}`);
        await client.getByLabel('E-mail').fill(email);
        await client.getByLabel(/Akceptuję regulamin rezerwacji/).check();
        await client.getByRole('button', { name: 'Wyślij kod' }).click();
        const mail = await waitForEmail(email, /Kod potwierdzenia/);
        await client.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
        const confirmed = client.waitForResponse(
          (r) => r.request().method() === 'POST' && /\/holds\/[^/]+\/confirm$/.test(r.url()),
        );
        await client.getByRole('button', { name: 'Potwierdź wizytę' }).click();
        await expect(client.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
        visits.push((await (await confirmed).json()).appointment.id);
        const products = client.getByTestId('booked-products');
        await products.getByRole('button', { name: '+ Dodaj produkt do tej wizyty' }).click();
        await products.getByRole('button', { name: /^Odbiorę przy wizycie/ }).click();
        await expect(products.getByText('Czeka w salonie — zapłacisz przy wizycie')).toBeVisible();
        await expect(products.getByText(/Razem za produkty:/)).toContainText(/25,00\s*zł/);
      } finally {
        await context.close();
      }
    });
  }

  await test.step('Ola sees her own visit and the reserved pomade', async () => {
    const specialist = await browser.newPage();
    try {
      await openCalendar(specialist, salon.olaEmail, salon.password, salon.day);
      // Colleagues' visits are in the calendar too (owner 27.12.2026).
      const all = specialist.getByTestId('calendar-day').locator('button.event');
      await expect(all).toHaveCount(3);
      const entries = all.filter({ hasText: 'Klient FQ 0' });
      await expect(entries).toHaveText(/09:00–10:00.*Klient FQ 0.*Strzyżenie męskie/);
      await entries.click();
      await expect(specialist.getByTestId('visit-to-hand')).toContainText('Pomada FQ');
    } finally {
      await specialist.close();
    }
  });

  await test.step('Settle all three visits; the owner sees 305 zł of services and 75 zł of products', async () => {
    // Shift only the three confirmed visits into the past so the owner can settle them.
    execFileSync(
      'psql',
      [
        (process.env.DATABASE_URL ?? '').split('?')[0]!,
        '-v',
        'ON_ERROR_STOP=1',
        '-v',
        `ids=${visits.join(',')}`,
        '-f',
        '-',
      ],
      {
        input: `UPDATE appointment
          SET start_at = start_at - interval '3 days',
              end_at = end_at - interval '3 days',
              blocked_until = blocked_until - interval '3 days'
          WHERE id = ANY(string_to_array(:'ids', ',')::uuid[])`,
      },
    );
    for (const id of visits) {
      const url = `${salon.base}/appointments/${id}`;
      const headers = salon.owner;
      const visit = await json<{ version: number }>(await request.get(url, { headers }));
      const done = await json<{ version: number }>(
        await request.post(url + '/status', {
          headers,
          data: { version: visit.version, status: 'completed' },
        }),
      );
      const { reservations } = await json<{ reservations: { id: string }[] }>(
        await request.get(url + '/reservations', { headers }),
      );
      expect(reservations).toHaveLength(1);
      await expect(
        await request.post(`${url}/reservations/${reservations[0]!.id}/hand-over`, { headers }),
      ).toBeOK();
      await expect(
        await request.post(url + '/payment', {
          headers,
          data: { version: done.version, paid: true, method: 'cash' },
        }),
      ).toBeOK();
    }
    await openCalendar(page, salon.ownerEmail, salon.password, addDays(salon.day, -3));
    await expect(page.getByTestId('calendar-day').locator('button.event')).toHaveCount(3);
    const till = page.getByTestId('till');
    await expect(till).toContainText(/Kasa dnia: 0,00/);
    await page.goto('/pl/app/calendar?date=' + todayIn('Europe/Warsaw'));
    await expect(till).toContainText(/Kasa dnia: 380,00\s*zł/);
    await till.getByRole('button', { name: 'Zamknij kasę' }).click();
    const form = page.getByTestId('till-close-form');
    await expect(form).toContainText(/Gotówka za wizyty tego dnia: 380,00\s*zł/);
    await expect(form).toContainText(/W tym produkty sprzedane przy wizytach: 75,00\s*zł/);
  });
});
