import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

/**
 * Task 352: "Pierwsze kroki" on the day screen of the business app (web preview of
 * apps/mobile-business). The salon has a service, a specialist who does it and her hours; the
 * card shows those three done and two left, "Zrób to" opens the salon's settings, and once the
 * terms, privacy policy and online booking are there the card is gone. Screenshot 352.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `app-first-steps-owner-${run}@example.com`;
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

test('business app: the owner sees what the salon still needs for online booking', async ({
  browser,
  request,
}) => {
  const owner = await verifiedUser(request, OWNER, 'Aleksander Owner');
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', { headers: owner, data: { name: 'GESTALT' } }),
  );
  const location = await json<{ id: string; version: number }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        // A name of its own: this salon ends up taking online bookings, so it is in the public
        // catalogue (booking.spec.ts expects one "Gestalt Barbershop" there).
        name: 'First Steps App Barbershop',
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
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
      data: { days: [{ weekday: 2, intervals: [{ start: '10:00', end: '18:00' }] }] },
    }),
  );

  const businessApp = await serveApp('mobile-business');
  try {
    const context = await browser.newContext({
      viewport: PHONE,
      locale: 'pl-PL',
      timezoneId: 'Europe/Warsaw',
      isMobile: true,
      extraHTTPHeaders: ADDRESS,
    });
    const phone = await context.newPage();
    const loading = phone.getByRole('progressbar', { name: 'Pierwsze kroki: Ładowanie…' });
    await phone.route(
      `**${base}/staff/${kasia.id}/working-hours`,
      async (route) => {
        await expect(loading).toBeVisible();
        await route.fulfill({ status: 503, json: {} });
      },
      { times: 1 },
    );
    await phone.goto(businessApp.url);
    await phone.getByLabel('E-mail lub telefon').fill(OWNER);
    await phone.getByRole('button', { name: 'Wyślij kod' }).click();
    const code = await waitForEmail(OWNER, /Kod logowania do aplikacji salonu/);
    await phone.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(code.text)![1]!);
    await phone.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(phone.getByRole('button', { name: 'Dziś', exact: true })).toBeVisible();

    await expect(phone.getByRole('alert').filter({ hasText: 'Coś poszło nie tak' })).toBeVisible();
    await phone.getByRole('button', { name: 'Odśwież: Pierwsze kroki', exact: true }).click();
    // React Native Web emits fixed pixel sizes. Enlarge the card text to at least 130%.
    await phone.addStyleTag({ content: '[dir="auto"] { font-size: 22.1px !important }' });
    const heading = phone.getByRole('heading', { name: 'Pierwsze kroki' });
    await expect(heading).toBeVisible();
    const details = phone.getByRole('button', { name: 'Więcej: Pierwsze kroki' });
    await expect(details).toHaveAttribute('aria-expanded', 'false');
    await expect(phone.getByRole('button', { name: /^Zrób to:/ })).toHaveCount(0);
    await details.click();
    await expect(details).toHaveAttribute('aria-expanded', 'true');
    await expect(phone.getByText('Do rezerwacji online zostało kroków: 2.')).toBeVisible();
    await expect(phone.getByLabel('1. Dodaj usługę z ceną i czasem — zrobione')).toBeVisible();
    await expect(phone.getByLabel('3. Ustaw specjaliście godziny pracy — zrobione')).toBeVisible();
    const legal = phone.getByRole('button', {
      name: 'Zrób to: Dodaj regulamin i politykę prywatności',
    });
    const label = legal.getByText('Dodaj regulamin i politykę prywatności');
    await expect(label).toHaveCSS('font-size', '22.1px');
    await legal.scrollIntoViewIfNeeded();
    await expect(legal).toBeInViewport({ ratio: 1 });
    expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(phone.getByRole('button', { name: /^Zrób to:/ })).toHaveCount(2);
    await phone.getByText('Pierwsze kroki').scrollIntoViewIfNeeded();
    await shot(phone, '352-business-app-first-steps');

    await legal.click();
    await expect(phone.getByRole('heading', { name: 'Ustawienia', exact: true })).toBeVisible();
    await phone.getByRole('button', { name: /^Regulamin i prywatność/ }).click();
    await expect(phone.getByRole('heading', { name: 'Regulamin i prywatność' })).toBeVisible();
    // The salon adds its texts and switches online booking on (here through the API).
    const online = await json<{ version: number }>(
      await request.patch(base, {
        headers: owner,
        data: {
          version: location.version,
          onlineBookingEnabled: true,
          bookingTerms: '# Regulamin rezerwacji\n\nRezerwacja jest bezpłatna.',
          privacyPolicy: '# Polityka prywatności\n\nAdministratorem danych jest GESTALT.',
        },
      }),
    );
    await phone.getByRole('button', { name: '‹ Ustawienia', exact: true }).click();
    await phone.getByRole('button', { name: '‹ Wróć', exact: true }).click();
    await expect(phone.getByRole('button', { name: 'Dziś', exact: true })).toBeVisible();
    await phone.waitForLoadState('networkidle');
    await expect(phone.getByText('Pierwsze kroki')).toHaveCount(0);
    await context.close();
    // Off again: booking.spec.ts counts the salons of the public catalogue.
    await json(
      await request.patch(base, {
        headers: owner,
        data: { version: online.version, onlineBookingEnabled: false },
      }),
    );
  } finally {
    businessApp.server.close();
  }
});
