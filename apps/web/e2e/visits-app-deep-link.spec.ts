import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

/**
 * Task Q2 (part 5): a link opens the client app (web preview of apps/mobile-client) at a salon.
 * (The file name keeps this after booking.spec.ts, which counts the salons of the catalogue.)
 * With `?service=…` the booking starts straight at the specialists of that service; with
 * `?service=…&staff=…` — at the free times of that specialist; with only `?staff=…` (part 8, a
 * specialist's QR code) — at the services, that specialist's times following; a plain salon link
 * opens the salon's page. Screenshots Q2-app-link-staff, Q2-app-link-time, Q2-app-link-qr-staff,
 * Q2-app-link-salon.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const PHONE = { width: 390, height: 844 };
const NAME = `Link Do Aplikacji ${run}`;
const OWNER = `app-deep-link-${run}@example.com`;

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/screenshots/${name}.png` });

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function onlineSalon(
  api: APIRequestContext,
): Promise<{ slug: string; serviceId: string; staffId: string }> {
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email: OWNER, password: PASSWORD, name: 'Aleksander Owner' },
    }),
  );
  const mail = await waitForEmail(OWNER, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  await json(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  );
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email: OWNER, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  const owner = { Authorization: `Bearer ${login.accessToken}` };
  const org = await json<{ id: string }>(
    await api.post('/v1/organizations', { headers: owner, data: { name: NAME } }),
  );
  const location = await json<{ id: string; slug: string }>(
    await api.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: NAME,
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
        onlineBookingEnabled: true,
        bookingTerms: '# Regulamin\n\nWizyta jest bezpłatna do odwołania.',
        privacyPolicy: `# Prywatność\n\nAdministratorem danych jest ${NAME}.`,
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
  const service = await json<{ id: string }>(
    await api.post(`${base}/services`, {
      headers: owner,
      data: { name: 'Strzyżenie męskie', durationMinutes: 45, priceGrosze: 9000 },
    }),
  );
  const staff = await json<{ id: string }>(
    await api.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Kasia', serviceIds: [service.id] },
    }),
  );
  // A second specialist: with one, the app would skip the "who" step (as the web page does).
  await json(
    await api.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Marek', serviceIds: [service.id] },
    }),
  );
  return { slug: location.slug, serviceId: service.id, staffId: staff.id };
}

test('a link opens the client app at the salon, service and specialist (task Q2)', async ({
  browser,
  request,
}) => {
  const { slug, serviceId, staffId } = await onlineSalon(request);
  const phone = await browser.newContext({ viewport: PHONE, isMobile: true, locale: 'pl-PL' });
  const clientApp = await serveApp('mobile-client');
  try {
    const app = await phone.newPage();
    // The salon's booking page link with the service: straight to "who".
    await app.goto(`${clientApp.url}/pl/b/${slug}?service=${serviceId}`);
    await expect(app.getByRole('heading', { name: 'Wybierz specjalistę' })).toBeVisible();
    await expect(app.getByRole('button', { name: /Kasia/ })).toBeVisible();
    await expect(app.getByRole('button', { name: /Marek/ })).toBeVisible();
    await shot(app, 'Q2-app-link-staff');

    // With the specialist too: straight to the free times.
    await app.goto(`${clientApp.url}/pl/b/${slug}?service=${serviceId}&staff=${staffId}`);
    await expect(app.getByRole('heading', { name: 'Wybierz termin' })).toBeVisible();
    await shot(app, 'Q2-app-link-time');

    // A specialist's QR code (only who) opens her own page (task N21).
    await app.goto(`${clientApp.url}/s/${slug}?utm_source=qr&staff=${staffId}`);
    await expect(app.getByRole('heading', { name: 'Kasia', exact: true })).toBeVisible();
    await expect(app.getByRole('button', { name: 'Umów wizytę: Kasia' })).toBeVisible();

    // Sent on to the services from there: "Umawiasz się do: Kasia", and after the service her
    // times at once — no "who" step (task Q2, part 8).
    const chosen = `${clientApp.url}/s/${slug}?utm_source=qr&step=service&staff=${staffId}`;
    await app.goto(chosen);
    await expect(app.getByRole('heading', { name: 'Wybierz usługę' })).toBeVisible();
    await expect(app.getByTestId('qr-staff')).toHaveText(/Umawiasz się do: Kasia/);
    await shot(app, 'Q2-app-link-qr-staff');
    await app.getByRole('button', { name: /Strzyżenie męskie/ }).click();
    await expect(app.getByRole('heading', { name: 'Wybierz termin' })).toBeVisible();
    await expect(app.getByRole('button', { name: /Marek/ })).toHaveCount(0);
    // "Inny specjalista" forgets the code's specialist: the usual "who" step follows.
    await app.goto(chosen);
    await app.getByRole('button', { name: 'Inny specjalista' }).click();
    await expect(app.getByTestId('qr-staff')).toHaveCount(0);
    await app.getByRole('button', { name: /Strzyżenie męskie/ }).click();
    await expect(app.getByRole('heading', { name: 'Wybierz specjalistę' })).toBeVisible();

    // The salon's short link alone: its page.
    await app.goto(`${clientApp.url}/s/${slug}?utm_source=qr`);
    await expect(app.getByRole('heading', { name: NAME })).toBeVisible();
    await expect(app.getByRole('button', { name: 'Umów wizytę' })).toBeVisible();
    await shot(app, 'Q2-app-link-salon');

    // Any other address: the app starts as usual.
    await app.goto(`${clientApp.url}/pl/salons`);
    await expect(
      app.getByRole('button', { name: 'Szukaj salonów i usług', exact: true }),
    ).toBeVisible();
  } finally {
    await phone.close();
    clientApp.server.close();
  }
});
