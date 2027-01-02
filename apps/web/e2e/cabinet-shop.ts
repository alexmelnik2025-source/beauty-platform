import { expect, type APIRequestContext, type APIResponse, type Browser } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

const PASSWORD = 'e2e-password-123';

export async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

/** A new owner with an empty salon. */
export async function createShop(request: APIRequestContext, email: string) {
  await json(
    await request.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, name: 'Anna Owner' },
    }),
  );
  const token = /token=([^\s&]+)/.exec((await waitForEmail(email, /Potwierdź adres/)).text)![1]!;
  await json(
    await request.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token) } }),
  );
  const { accessToken } = await json<{ accessToken: string }>(
    await request.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  const headers = { Authorization: `Bearer ${accessToken}` };
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', { headers, data: { name: 'Studio' } }),
  );
  const location = await json<{ id: string }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers,
      data: {
        name: 'Studio Prosta',
        addressLine: 'ul. Prosta 1',
        city: 'Warszawa',
        postalCode: '00-001',
      },
    }),
  );
  return { headers, base: `/v1/organizations/${org.id}/locations/${location.id}` };
}

/** The cabinet with this owner signed in. */
export async function openCabinet(browser: Browser, email: string, width: number) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    locale: 'pl-PL',
    // Password sign-ins are limited per address (task 153): this one comes from its own.
    extraHTTPHeaders: freshAddress(),
  });
  const page = await context.newPage();
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/pl\/app\/calendar/);
  return page;
}
