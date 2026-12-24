import { refreshCalendarDay, stepCalendarDay } from './calendar-day-navigation';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { addDays, todayIn } from '../../mobile-business/src/day';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

/**
 * Task 366: "Klienci widzą teraz" on the business app's day screen (web preview of
 * apps/mobile-business). Kasia works around the clock: clients see "Otwarte · do północy".
 * A vacation for today, and after pulling to refresh the owner sees what clients see — closed until
 * tomorrow, "nieczynne" today. Screenshots 366, 366a. At the end online booking is switched off
 * again, so the salon does not show up in the catalogue of the specs that follow.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `app-clients-now-${run}@example.com`;
const NAME = `Klienci Widzą ${run}`;
const PHONE = { width: 320, height: 844 };
// An address of its own for sign-up and sign-in (reserved for tests, RFC 2544).
const n = Math.floor(Math.random() * 65_536);
const ADDRESS = { 'x-forwarded-for': `198.19.${n >> 8}.${n & 255}` };

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/screenshots/${name}.png` });

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function verifiedUser(api: APIRequestContext, email: string, name: string) {
  await json(
    await api.post('/v1/auth/register', {
      headers: ADDRESS,
      data: { email, password: PASSWORD, name },
    }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  expect(token, 'verification link').toBeTruthy();
  await json(
    await api.post('/v1/auth/verify-email', {
      headers: ADDRESS,
      data: { token: decodeURIComponent(token!) },
    }),
  );
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: ADDRESS,
      data: { email, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  return { Authorization: `Bearer ${login.accessToken}` };
}

test('business app: the owner sees the salon as clients see it now', async ({
  browser,
  request,
}) => {
  const owner = await verifiedUser(request, OWNER, 'Aleksander Owner');
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', { headers: owner, data: { name: NAME } }),
  );
  // The API uses its real clock. If Warsaw will cross midnight during the test, London is still on the same day.
  const warsaw = 'Europe/Warsaw';
  const deadline = new Date(Date.now() + test.info().timeout);
  const timezone = todayIn(warsaw) === todayIn(warsaw, deadline) ? warsaw : 'Europe/London';
  const location = await json<{ id: string; slug: string }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: NAME,
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        timezone,
        postalCode: '01-233',
        onlineBookingEnabled: true,
        bookingTerms: '# Regulamin\n\nWizyta jest bezpłatna do odwołania.',
        privacyPolicy: `# Prywatność\n\nAdministratorem danych jest ${NAME}.`,
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
  const service = await json<{ id: string }>(
    await request.post(`${base}/services`, {
      headers: owner,
      data: { name: 'Strzyżenie męskie', durationMinutes: 45, priceGrosze: 9000 },
    }),
  );
  const kasia = await json<{ id: string }>(
    await request.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Kasia', serviceIds: [service.id] },
    }),
  );
  await json(
    await request.put(`${base}/staff/${kasia.id}/working-hours`, {
      headers: owner,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '00:00', end: '24:00' }],
        })),
      },
    }),
  );

  const businessApp = await serveApp('mobile-business');
  try {
    const context = await browser.newContext({
      viewport: PHONE,
      locale: 'pl-PL',
      timezoneId: warsaw,
      isMobile: true,
      extraHTTPHeaders: ADDRESS,
    });
    const phone = await context.newPage();
    const { todayHours } = await json<{ todayHours: { date: string } }>(
      await request.get(`/v1/public/locations/${location.slug}`),
    );
    const today = todayHours.date;
    // The API calculates today's hours on the salon's local date. Keep the phone on that date.
    await phone.clock.setFixedTime(new Date(`${today}T12:00:00Z`));
    await phone.goto(businessApp.url);
    await phone.getByLabel('E-mail lub telefon').fill(OWNER);
    await phone.getByRole('button', { name: 'Wyślij kod' }).click();
    const code = await waitForEmail(OWNER, /Kod logowania do aplikacji salonu/);
    await phone.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(code.text)![1]!);
    await phone.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(phone.getByRole('button', { name: 'Dziś', exact: true })).toBeVisible();

    const card = phone.getByTestId('clients-now');
    const open = card.getByLabel('Klienci widzą teraz: Otwarte · do północy', { exact: true });
    const actions = phone.getByRole('button', { name: 'Działania kalendarza' });
    await actions.click();
    await expect(phone.getByRole('button', { name: 'Wyślij plan dnia' })).toBeEnabled();
    await actions.click();
    await phone.getByTestId('calendar-summary-action').click();
    await expect(open).toBeVisible();
    const loading = phone.getByRole('progressbar', { name: 'Klienci widzą teraz: Ładowanie…' });
    await phone.route(
      `**/v1/public/locations/${location.slug}`,
      async (route) => {
        await expect(loading).toBeVisible();
        await route.fulfill({ status: 503, json: {} });
      },
      { times: 1 },
    );
    await refreshCalendarDay(phone);
    await expect(phone.getByRole('alert').filter({ hasText: 'Coś poszło nie tak' })).toBeVisible();
    await phone.getByRole('button', { name: 'Odśwież: Klienci widzą teraz', exact: true }).click();
    // React Native Web emits fixed pixel sizes. Enlarge the card text to at least 130%.
    await phone.addStyleTag({ content: '[dir="auto"] { font-size: 22.1px !important }' });
    await expect(open).toBeVisible();
    const details = card.getByRole('button', { name: 'Więcej: Klienci widzą teraz' });
    await expect(details).toHaveAttribute('aria-expanded', 'false');
    await expect(card.getByText(/Dziś dla klientów/)).toHaveCount(0);
    await details.click();
    await expect(card).toContainText('Dziś dla klientów: 00:00–24:00');
    await card.scrollIntoViewIfNeeded();
    await shot(phone, '366-business-app-clients-now');

    // Not on other days: it is about now.
    await phone.getByTestId('day-summary-back').click();
    await stepCalendarDay(phone, 1);
    await phone.getByTestId('calendar-summary-action').click();
    await expect(card).toHaveCount(0);
    await phone.getByTestId('day-summary-back').click();
    await stepCalendarDay(phone, -1);
    await phone.getByTestId('calendar-summary-action').click();
    await expect(open).toBeVisible();

    // A vacation for the whole of today: after pulling to refresh, closed until tomorrow.
    const tomorrow = addDays(today, 1);
    await json(
      await request.post(`${base}/staff/${kasia.id}/time-off`, {
        headers: owner,
        data: { start: `${today}T00:00`, end: `${tomorrow}T00:00`, note: 'Urlop' },
      }),
    );
    await refreshCalendarDay(phone);
    const closed = card.getByLabel('Klienci widzą teraz: Zamknięte · otwarcie: jutro, 00:00');
    await expect(closed).toHaveCSS('font-size', '22.1px');
    // Refresh replaces the status line with a spinner inside the same card.
    await card.scrollIntoViewIfNeeded();
    await expect(closed).toBeInViewport({ ratio: 1 });
    await expect.poll(() => closed.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await details.click();
    await expect(card).toContainText('Dziś dla klientów: nieczynne');
    await card.scrollIntoViewIfNeeded();
    await shot(phone, '366a-business-app-clients-now-closed');

    // booking.spec.ts expects its salon to be the only one in the catalogue: online booking off.
    const current = await json<{ version: number }>(await request.get(base, { headers: owner }));
    await json(
      await request.patch(base, {
        headers: owner,
        data: { version: current.version, onlineBookingEnabled: false },
      }),
    );
    await refreshCalendarDay(phone);
    await expect(card).toContainText('Wyłączona — strona rezerwacji jest niedostępna.');
    await expect(card.getByRole('button')).toHaveCount(0);
    await context.close();
  } finally {
    businessApp.server.close();
    // Even when a step above fails, leave the catalogue to booking.spec.ts (its salon alone).
    const current = await json<{ version: number; onlineBookingEnabled: boolean }>(
      await request.get(base, { headers: owner }),
    );
    if (current.onlineBookingEnabled) {
      await request.patch(base, {
        headers: owner,
        data: { version: current.version, onlineBookingEnabled: false },
      });
    }
  }
});
