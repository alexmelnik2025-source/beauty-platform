import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';
import { searchFor } from './salon-search';

/**
 * Task 537: "Sprawdź kartę podarunkową" on the salon page. The salon sold a 200 zł gift voucher and the client
 * already paid 50 zł with it. On the salon page the client opens "Masz kartę podarunkową?", types
 * a wrong code (the salon has no such voucher), then the right one in small letters with a dash —
 * and sees "Zostało 150,00 zł z 200,00 zł" and the last day (screenshot 537). Nothing about who the
 * voucher is for is shown.
 * Task 538: the same on the salon screen of the client app (screenshot 538).
 * Task 539: the link from a printed voucher (`?bon=<code>`) shows the answer at once (screenshot 539).
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `voucher-check-owner-${run}@example.com`;
const PHONE = { width: 390, height: 844 };

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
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

test('the client checks what is left on a gift voucher on the salon page', async ({
  browser,
  request,
}) => {
  const owner = await verifiedUser(request, OWNER, 'Aleksander Owner');
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', { headers: owner, data: { name: 'GESTALT' } }),
  );
  const location = await json<{ id: string; slug: string; version: number }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        // A name of its own: while it takes online bookings it is in the public catalogue.
        name: 'Voucher Check Barbershop',
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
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
  const service = await json<{ id: string }>(
    await request.post(`${base}/services`, {
      headers: owner,
      data: { name: 'Strzyżenie męskie', durationMinutes: 45, priceGrosze: 9000 },
    }),
  );
  await json(
    await request.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Kasia', serviceIds: [service.id] },
    }),
  );
  const until = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
  const voucher = await json<{ id: string; code: string }>(
    await request.post(`${base}/gift-vouchers`, {
      headers: owner,
      data: { amountGrosze: 20000, recipient: 'Jan Kowalski', validUntil: until },
    }),
  );
  await json(
    await request.post(`${base}/gift-vouchers/${voucher.id}/redeem`, {
      headers: owner,
      data: { amountGrosze: 5000 },
    }),
  );

  const context = await browser.newContext({ viewport: PHONE });
  const page = await context.newPage();
  await page.goto(`/pl/b/${location.slug}`);
  await expect(page.getByRole('heading', { name: 'Voucher Check Barbershop' })).toBeVisible();
  await page.getByRole('button', { name: 'Masz kartę podarunkową? Sprawdź, ile zostało' }).click();
  const section = page.getByRole('region', { name: 'Sprawdź kartę podarunkową' });
  const code = section.getByLabel('Kod karty podarunkowej');
  await expect(code).toBeFocused();

  // Task 706: "Sprawdź" with no code — said under the field (the button was silently off).
  const checkButton = section.getByRole('button', { name: 'Sprawdź', exact: true });
  await checkButton.click();
  await expect(section.getByRole('alert')).toHaveText('Uzupełnij to pole.');
  await expect(code).toHaveAttribute('aria-invalid', 'true');
  await expect(code).toBeFocused();
  await page.screenshot({ path: 'e2e/screenshots/706-voucher-check-empty.png' });
  // Too short to be a code: no such voucher.
  await code.fill('ab');
  await checkButton.click();
  await expect(section.getByRole('alert')).toHaveText(
    'Ten salon nie ma karty podarunkowej z takim kodem. Sprawdź litery i cyfry.',
  );

  await code.fill('ZZZZ-ZZZZ');
  await section.getByRole('button', { name: 'Sprawdź', exact: true }).click();
  await expect(section.getByRole('alert')).toHaveText(
    'Ten salon nie ma karty podarunkowej z takim kodem. Sprawdź litery i cyfry.',
  );
  // Task Q5: the error is at the code field (red frame) and goes away once the client types.
  await expect(code).toHaveAttribute('aria-invalid', 'true');
  await page.screenshot({ path: 'e2e/screenshots/q5-voucher-code-error.png' });

  await code.fill(`${voucher.code.slice(0, 4).toLowerCase()}-${voucher.code.slice(4)}`);
  await section.getByRole('button', { name: 'Sprawdź', exact: true }).click();
  const result = section.getByRole('status');
  await expect(result).toContainText(/Zostało 150,00\s?zł z 200,00\s?zł/);
  await expect(result).toContainText('Ważna · Ważna do');
  await expect(result).toContainText('Kartą podarunkową płacisz w salonie, przy wizycie.');
  await expect(section.getByRole('alert')).toHaveCount(0);
  await expect(code).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Jan Kowalski')).toHaveCount(0);
  await section.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'e2e/screenshots/537.png' });

  // Task 539: the QR code of a printed voucher (or the link in "Wyślij kartę podarunkową") opens the page with
  // the code filled in — the answer is there at once.
  await page.goto(`/pl/b/${location.slug}?bon=${voucher.code}`);
  const fromLink = page
    .getByRole('region', { name: 'Sprawdź kartę podarunkową' })
    .getByRole('status');
  await expect(fromLink).toContainText(/Zostało 150,00\s?zł z 200,00\s?zł/);
  await expect(page.getByLabel('Kod karty podarunkowej')).toHaveValue(voucher.code);
  await fromLink.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'e2e/screenshots/539.png' });
  await context.close();

  // Task 538: the client app — the salon found in the catalogue, the voucher checked there.
  const clientApp = await serveApp('mobile-client');
  const phone = await browser.newContext({
    viewport: PHONE,
    isMobile: true,
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
    extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.138' },
  });
  try {
    const app = await phone.newPage();
    await app.goto(clientApp.url);
    // A click before the app is ready to answer it does nothing (seen once in CI): try again.
    await expect(async () => {
      await app.getByRole('button', { name: 'Szukaj salonów i usług', exact: true }).click();
      await expect(app.getByRole('heading', { name: 'Znajdź salon' })).toBeVisible({
        timeout: 3_000,
      });
    }).toPass({ timeout: 20_000 });
    await searchFor(
      app.getByLabel('Czego szukasz? Usługa, salon, miasto lub ulica'),
      'Voucher Check Barbershop',
    );
    await app
      .getByRole('article', { name: 'Voucher Check Barbershop' })
      .getByRole('button', { name: 'Zobacz salon' })
      .click();
    await app.getByRole('button', { name: 'Mam kartę podarunkową', exact: true }).click();
    await app.getByLabel('Kod karty podarunkowej').fill(voucher.code.toLowerCase());
    await app.getByRole('button', { name: 'Sprawdź', exact: true }).click();
    const appResult = app.getByRole('status').filter({ hasText: 'Zostało' });
    await expect(appResult).toContainText(/Zostało\s*150\s?zł\s*z 200\s?zł/);
    await expect(appResult).toContainText('Pokaż kod w salonie przy płatności.');
    await expect(app.getByText('Jan Kowalski')).toHaveCount(0);
    await appResult.scrollIntoViewIfNeeded();
    await app.screenshot({ path: 'e2e/screenshots/538.png' });
  } finally {
    await phone.close();
    clientApp.server.close();
  }

  // Out of the public catalogue again: other tests count its salons.
  await json(
    await request.patch(base, {
      headers: owner,
      data: { version: online.version, onlineBookingEnabled: false },
    }),
  );
});
