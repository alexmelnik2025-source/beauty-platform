import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type APIResponse } from '@playwright/test';
import { addDays, todayIn, formatDay } from '../lib/time';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

async function json(response: APIResponse) {
  await expect(response).toBeOK();
  return response.json();
}
async function salon(page: Page, dayOff: string) {
  const request = page.request;
  const email = 'h049-' + randomUUID() + '@example.com',
    password = randomUUID();
  await json(
    await request.post('/v1/auth/register', { data: { email, password, name: 'Calendar owner' } }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await expect(
    await request.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token) } }),
  ).toBeOK();
  const login = await json(
    await request.post('/v1/auth/login', { data: { email, password, clientType: 'web' } }),
  );
  const headers = { Authorization: 'Bearer ' + login.accessToken };
  const post = async (path: string, data: object) =>
    json(await request.post(path, { headers, data }));
  const org = await post('/v1/organizations', { name: 'Calendar H049', country: 'PL' });
  const locations = '/v1/organizations/' + org.id + '/locations';
  const location = await post(locations, {
    name: 'Studio H049',
    country: 'PL',
    addressLine: 'Testowa 1',
    city: 'Warszawa',
    postalCode: '00-001',
    slotStepMinutes: 15,
  });
  const base = locations + '/' + location.id;
  const service = await post(base + '/services', {
    name: 'Strzyżenie H049',
    durationMinutes: 30,
    priceGrosze: 7000,
  });
  const staff = await post(base + '/staff', { displayName: 'Ola', serviceIds: [service.id] });
  await expect(
    await request.put(base + '/staff/' + staff.id + '/working-hours', {
      headers,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals:
            weekday === (new Date(dayOff).getUTCDay() || 7)
              ? []
              : [
                  { start: '09:00', end: '10:00' },
                  { start: '10:30', end: '12:00' },
                ],
        })),
      },
    }),
  ).toBeOK();
  await expect(
    await request.patch(base, {
      headers,
      data: {
        version: location.version,
        onlineBookingEnabled: true,
        bookingTerms: 'Rezerwacja w Studio H049 jest bezpłatna.',
        privacyPolicy: 'Administratorem danych jest Studio H049.',
      },
    }),
  ).toBeOK();
  return { slug: location.slug, staffId: staff.id };
}

test.use({ viewport: { width: 320, height: 844 }, extraHTTPHeaders: freshAddress() });

test('H049: online starts match the salon calendar across leave, a day off, a break and a block', async ({
  page,
  browser,
}) => {
  const leave = addDays(todayIn('Europe/Warsaw'), 2);
  const second = addDays(leave, 1);
  const off = addDays(leave, 2);
  const work = addDays(leave, 3);
  const { slug, staffId } = await salon(page, off);
  await page.goto('/pl/app/team');
  const largeText = { content: 'html {font-size:200% !important}' };
  await page.addStyleTag(largeText);
  await page.getByRole('button', { name: /Ola/ }).click();
  const absence = page.locator('section[aria-labelledby=staff-time-off]');
  await absence.locator('[name=start]').fill(leave + 'T00:00');
  await absence.locator('[name=end]').fill(off + 'T00:00');
  await absence.locator('input[maxlength="200"]').fill('Urlop H049');
  await absence.getByText('Dodaj nieobecność').click();
  await expect(absence.getByText(/Urlop H049/)).toBeVisible();

  const calendar = async (date: string) => {
    await page.goto('/pl/app/calendar?date=' + date);
    await page.addStyleTag(largeText);
    const column = page.locator(`[data-staff-col="${staffId}"][data-col-date="${date}"]`);
    await expect(column).toBeVisible();
    await expect(page.locator('.staff-head small')).toHaveText(
      date === off ? 'Wolne' : '09:00–10:00, 10:30–12:00',
    );
    return column;
  };
  const client = await browser.newPage({
    viewport: { width: 320, height: 844 },
    extraHTTPHeaders: freshAddress(),
  });
  try {
    const openBooking = async () => {
      await client.goto('/pl/b/' + slug);
      await client.addStyleTag(largeText);
      await client.getByRole('button', { name: /Strzyżenie H049/ }).click();
      await client.getByRole('button', { name: /Ola/ }).click();
    };
    const selectDay = async (date: string) => {
      const day = client
        .locator('.day-strip')
        .getByRole('button', { name: formatDay(date, 'pl-PL'), exact: true });
      await day.click();
      await expect(day).toHaveAttribute('aria-pressed', 'true');
    };
    const times = client.locator('.times button');
    await openBooking();
    for (const date of [leave, second, off]) {
      const column = await calendar(date);
      if (date === off) await expect(column.locator('.work')).toHaveCount(0);
      else await expect(column.locator('.block')).toHaveText('Urlop H049');
      await selectDay(date);
      await expect(client.getByText('Brak wolnych terminów tego dnia.')).toBeVisible();
      await expect(times).toHaveCount(0);
    }
    const column = await calendar(work);
    await expect(column.locator('.work')).toHaveCount(2);
    await selectDay(work);
    // A 30-minute service may end at the break or closing, but cannot straddle either.
    await expect(times).toHaveText([
      '09:00',
      '09:15',
      '09:30',
      '10:30',
      '10:45',
      '11:00',
      '11:15',
      '11:30',
    ]);
    await page
      .getByRole('button', { name: /Nowa wizyta/ })
      .first()
      .click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Zablokuj czas' }).click();
    await dialog.getByLabel('Pracownik').selectOption(staffId);
    await expect(dialog.getByLabel('Początek · Data')).toHaveValue(work);
    for (const [label, minutes] of [
      ['Początek', '00'],
      ['Koniec', '30'],
    ] as const) {
      const clock = dialog.getByRole('group', { name: label, exact: true });
      await clock
        .getByRole('listbox', { name: 'Godziny' })
        .getByRole('option', { name: '11', exact: true })
        .click();
      await clock
        .getByRole('listbox', { name: 'Minuty' })
        .getByRole('option', { name: minutes, exact: true })
        .click();
    }
    await dialog.getByLabel('Powód (opcjonalnie)').fill('Blokada H049');
    await dialog.getByRole('button', { name: 'Zapisz', exact: true }).click();
    await expect(column.locator('.block')).toHaveText('Blokada H049');
    await openBooking();
    await selectDay(work);
    await expect(times).toHaveText(['09:00', '09:15', '09:30', '10:30', '11:30']);
  } finally {
    await client.close();
  }
});
