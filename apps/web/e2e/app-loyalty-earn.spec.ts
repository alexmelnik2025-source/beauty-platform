import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { waitForEmail } from './mailpit';
import { openBusinessMenu, serveApp } from './mobile-app';

/**
 * Task 347: "Pieczątki i punkty za usługi" in "Program lojalnościowy" of the business app (web
 * preview of apps/mobile-business). The owner gives "Broda" 2 stamps and "Strzyżenie" none; a
 * wrong number is pointed out with the service's name. Screenshot 347.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `app-loyalty-earn-owner-${run}@example.com`;
const PHONE = { width: 390, height: 844 };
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

test('business app: the owner sets cashback per service', async ({ browser, request }) => {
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
  const services: Record<string, string> = {};
  for (const [name, priceGrosze] of [
    ['Strzyżenie', 9000],
    ['Broda', 6000],
    ['Mycie głowy', 2000],
  ] as const) {
    const service = await json<{ id: string }>(
      await request.post(`${base}/services`, {
        headers: owner,
        data: { name, durationMinutes: 30, priceGrosze, bufferMinutes: 0 },
      }),
    );
    services[name] = service.id;
  }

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
    await phone.goto(businessApp.url);
    await phone.getByLabel('E-mail lub telefon').fill(OWNER);
    await phone.getByRole('button', { name: 'Wyślij kod' }).click();
    const code = await waitForEmail(OWNER, /Kod logowania do aplikacji salonu/);
    await phone.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(code.text)![1]!);
    await phone.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(phone.getByRole('button', { name: 'Dziś' })).toBeVisible();

    await openBusinessMenu(phone, 'Program lojalnościowy');

    const add = phone.getByRole('button', { name: '+ Dodaj grupę z innym %' });
    const rate = phone.getByLabel('% od zapłaconej kwoty za te usługi', { exact: true });
    const save = phone.getByRole('button', { name: 'Zapisz · 1 usługa' });
    const general = phone.getByRole('button', { name: /Zmień · Wszystkie pozostałe usługi/ });
    for (const name of Object.keys(services)) await expect(general).toContainText(name);
    await add.click();
    await phone.getByRole('checkbox', { name: 'Broda' }).click();
    await rate.fill('2,5');
    await save.click();
    await expect(rate).toHaveAccessibleDescription('! Wpisz liczbę od 0 do 50.');
    await rate.fill('2');
    await shot(phone, '347-business-app-loyalty-earn-rules');
    await save.click();
    await expect(phone.getByRole('button', { name: 'Zmień · 1 usługa · 2%' })).toContainText(
      'Broda',
    );
    await add.click();
    await phone.getByRole('checkbox', { name: 'Strzyżenie' }).click();
    await rate.fill('0');
    await save.click();
    await expect(phone.getByRole('button', { name: 'Zmień · Bez bonusów · 0%' })).toContainText(
      'Strzyżenie',
    );
    await expect(phone.getByText('Zasady programu zapisane.')).toBeVisible();
    await expect(general).toContainText('Mycie głowy');
    await expect(general).not.toContainText(/Broda|Strzyżenie/);
    await context.close();
  } finally {
    businessApp.server.close();
  }

  const saved = await json<{ earnRules: { serviceId: string; points: number }[] }>(
    await request.get(`/v1/organizations/${org.id}/loyalty/program`, { headers: owner }),
  );
  expect(
    saved.earnRules
      .map((r) => [r.serviceId, r.points])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  ).toEqual(
    [
      [services['Strzyżenie'], 0],
      [services['Broda'], 2],
    ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
});
