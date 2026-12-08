import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { freshAddress } from './addresses';
import { listTo, textOf, waitForEmail } from './mailpit';

/**
 * QA 30.11.2026, B1 and B2 — getting back into the salon dashboard in the browser:
 * B1: "Nie pamiętasz hasła?" on /pl/login → the e-mail → /reset-password → the new password.
 * B2: a person invited to the team has no password (they joined with a code); /pl/login also
 * signs in with a one-time code from the e-mail, like the business app.
 */

const PASSWORD = 'e2e-password-123';
const NEW_PASSWORD = 'e2e-new-password-456';
const run = Date.now().toString(36);
const OWNER = `reset-owner-${run}@example.com`;
const MANAGER = `code-manager-${run}@example.com`;
const PHONE = { width: 390, height: 844 };

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function verifiedOwner(api: APIRequestContext, email: string) {
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, name: 'Aleksander Owner' },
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

/** The sign-in code of a new "Kod logowania" e-mail (one more than `before` of them). */
async function nextCode(address: string, before: number): Promise<string> {
  const until = Date.now() + 20_000;
  for (;;) {
    const codes = (await listTo(address)).filter((m) => /Kod logowania/.test(m.Subject));
    if (codes.length > before) return /Kod: (\d{6})/.exec(await textOf(codes[0]!.ID))![1]!;
    if (Date.now() > until) throw new Error(`No new sign-in code for ${address}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

const codeMails = async (address: string) =>
  (await listTo(address)).filter((m) => /Kod logowania/.test(m.Subject)).length;

test('B1: a forgotten password is reset from the sign-in page', async ({ page, request }) => {
  await verifiedOwner(request, OWNER);
  await page.setViewportSize(PHONE);
  await page.setExtraHTTPHeaders(freshAddress());

  await page.goto('/pl/login');
  await page.locator('input[type="email"]').fill(OWNER);
  await page.getByRole('link', { name: 'Nie pamiętasz hasła?' }).click();
  await page.waitForURL(/\/pl\/forgot-password/);
  await expect(page.getByRole('heading', { name: 'Reset hasła' })).toBeVisible();
  const email = page.locator('input[name="email"]');
  // The address typed on the sign-in page comes along.
  await expect(email).toHaveValue(OWNER);

  // Owner's rule: errors at the field.
  await email.fill('');
  await page.getByRole('button', { name: 'Wyślij link' }).click();
  await expect(page.locator('#forgot-email-error')).toHaveText('Uzupełnij to pole.');
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(email).toBeFocused();
  await email.fill('reset@example');
  await expect(page.locator('#forgot-email-error')).toHaveCount(0);
  await page.getByRole('button', { name: 'Wyślij link' }).click();
  await expect(page.locator('#forgot-email-error')).toHaveText('Sprawdź adres e-mail.');
  await page.screenshot({ path: 'e2e/screenshots/b1-forgot-email-error.png' });

  // An address without an account gets exactly the same answer (no account enumeration).
  const nobody = `nobody-${run}@example.com`;
  await email.fill(nobody);
  await page.getByRole('button', { name: 'Wyślij link' }).click();
  await expect(page.getByRole('status')).toHaveText(
    `Jeśli istnieje konto z adresem ${nobody}, wysłaliśmy na niego link do ustawienia nowego hasła. Link jest ważny 1 godzinę.`,
  );

  await page.goto(`/pl/forgot-password?email=${encodeURIComponent(OWNER)}`);
  await page.getByRole('button', { name: 'Wyślij link' }).click();
  await expect(page.getByRole('status')).toContainText(`Jeśli istnieje konto z adresem ${OWNER}`);
  await page.screenshot({ path: 'e2e/screenshots/b1-forgot-sent.png' });
  expect(await listTo(nobody)).toHaveLength(0);

  // NB-5: the link opens the page in the language the reset was asked in: /pl/reset-password.
  const mail = await waitForEmail(OWNER, /Reset hasła/);
  const path = /https?:\/\/[^/\s]+(\/pl\/reset-password\?token=\S+)/.exec(mail.text)?.[1];
  expect(path, 'reset link').toBeTruthy();
  await page.goto(path!);
  await page.waitForURL(/\/pl\/reset-password\?token=/);
  await expect(page.getByRole('heading', { name: 'Nowe hasło' })).toBeVisible();
  const password = page.locator('input[name="password"]');
  const repeat = page.locator('input[name="repeat"]');
  const save = page.getByRole('button', { name: 'Ustaw hasło' });

  // The same rule as at sign-up; both errors at their own field.
  await password.fill('short');
  await save.click();
  await expect(page.locator('#reset-password-error')).toHaveText('Co najmniej 10 znaków');
  await expect(password).toHaveAttribute('aria-invalid', 'true');
  await expect(password).toHaveAttribute('aria-describedby', 'reset-password-error');
  await expect(password).toBeFocused();
  await password.fill(NEW_PASSWORD);
  await expect(page.locator('#reset-password-error')).toHaveCount(0);
  await repeat.fill(`${NEW_PASSWORD}x`);
  await save.click();
  await expect(page.locator('#reset-repeat-error')).toHaveText('Hasła się różnią.');
  await expect(repeat).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('.alert')).toHaveCount(0);
  await page.screenshot({ path: 'e2e/screenshots/b1-reset-field-errors.png' });

  // Changing the language keeps the link's code.
  await page.locator('.lang-menu summary').click();
  await page.getByRole('link', { name: 'EN' }).click();
  await page.waitForURL(/\/en\/reset-password\?token=/);
  await expect(page.getByRole('heading', { name: 'New password' })).toBeVisible();
  await page.goto(path!);

  await password.fill(NEW_PASSWORD);
  await repeat.fill(NEW_PASSWORD);
  await save.click();
  await expect(page.getByRole('status')).toHaveText('Hasło zmienione. Zaloguj się nowym hasłem.');
  await page.screenshot({ path: 'e2e/screenshots/b1-reset-done.png' });
  await page.getByRole('link', { name: 'Zaloguj się', exact: true }).click();
  await page.waitForURL(/\/pl\/login/);
  await page.locator('input[type="email"]').fill(OWNER);
  await page.locator('input[type="password"]').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/pl\/app\//);

  // The link works once.
  await page.goto(path!);
  await password.fill('another-password-789');
  await repeat.fill('another-password-789');
  await save.click();
  await expect(page.getByText('Link jest nieważny lub już użyty. Poproś o nowy.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Wyślij nowy link' })).toHaveAttribute(
    'href',
    '/pl/forgot-password',
  );
});

test('B2: an invited manager without a password signs back in with a code', async ({
  page,
  request,
}) => {
  const owner = await verifiedOwner(request, `code-owner-${run}@example.com`);
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', { headers: owner, data: { name: 'GESTALT' } }),
  );
  const location = await json<{ id: string }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: 'Gestalt Barbershop',
        addressLine: 'ul. Łopuszańska 57',
        city: 'Warszawa',
        postalCode: '02-232',
      },
    }),
  );
  await json(
    await request.post(`/v1/organizations/${org.id}/invitations`, {
      headers: owner,
      data: { email: MANAGER, role: 'manager', locationIds: [location.id] },
    }),
  );
  // The manager joins with a code (as in the business app) and so has no password.
  const address = freshAddress();
  await json(await request.post('/v1/auth/code', { headers: address, data: { email: MANAGER } }));
  const joinCode = await nextCode(MANAGER, 0);
  await json(
    await request.post('/v1/auth/code/verify', {
      headers: address,
      data: { email: MANAGER, code: joinCode, clientType: 'mobile' },
    }),
  );

  await page.setViewportSize(PHONE);
  await page.setExtraHTTPHeaders(freshAddress());
  await page.goto('/pl/login');
  // A password does not work — there is none.
  await page.locator('input[type="email"]').fill(MANAGER);
  await page.locator('input[type="password"]').fill('some-guess-123');
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(page.locator('#login-password-error')).toHaveText('Nieprawidłowy e-mail lub hasło.');

  // The quiet way: "Zaloguj się kodem z e-maila"; the typed address stays.
  await page.getByRole('link', { name: 'Zaloguj się kodem z e-maila' }).click();
  await expect(page).toHaveURL(/\/pl\/login\?via=code/);
  await expect(page.getByText('Wyślemy jednorazowy kod na Twój e-mail.')).toBeVisible();
  const email = page.locator('input[name="email"]');
  await expect(email).toHaveValue(MANAGER);
  await expect(page.locator('input[type="password"]')).toHaveCount(0);

  // Errors at the field before anything is sent.
  await email.fill('');
  await page.getByRole('button', { name: 'Wyślij kod' }).click();
  await expect(page.locator('#login-email-error')).toHaveText('Uzupełnij to pole.');
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(email).toBeFocused();
  await email.fill(MANAGER);
  await expect(page.locator('#login-email-error')).toHaveCount(0);

  // A refusal that is not about a field is said under the button that was pressed.
  await page.route('**/v1/auth/code', (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow' } } }),
  );
  const sendCode = page.getByRole('button', { name: 'Wyślij kod' });
  await sendCode.click();
  await expect(page.locator('#login-submit-error')).toHaveText('Zbyt wiele prób. Odczekaj chwilę.');
  await expect(sendCode).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(page.locator('.alert')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'wait' });

  const before = await codeMails(MANAGER);
  await sendCode.click();
  await expect(page.getByRole('status')).toHaveText(
    `Jeśli ten adres ma dostęp do panelu, wysłaliśmy na ${MANAGER} kod. Jest ważny 10 minut.`,
  );
  const code = await nextCode(MANAGER, before);

  // A wrong code is said at the code field.
  const codeField = page.getByLabel('Kod z e-maila');
  await codeField.fill(code === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: 'Zaloguj się', exact: true }).click();
  await expect(page.locator('#login-code-error')).toHaveText('Nieprawidłowy kod.');
  await expect(codeField).toHaveAttribute('aria-invalid', 'true');
  await expect(codeField).toHaveAttribute('aria-describedby', 'login-code-error');
  await expect(page.locator('.alert')).toHaveCount(0);
  await page.screenshot({ path: 'e2e/screenshots/b2-login-code-error.png' });
  await codeField.fill(code);
  await expect(page.locator('#login-code-error')).toHaveCount(0);
  await page.screenshot({ path: 'e2e/screenshots/b2-login-code.png' });
  await page.getByRole('button', { name: 'Zaloguj się', exact: true }).click();
  await page.waitForURL(/\/pl\/app\/calendar/);

  // Back to the password form from the code form.
  await page.context().clearCookies();
  await page.goto('/pl/login?via=code');
  await expect(page.getByRole('button', { name: 'Wyślij kod' })).toBeVisible();
  await page.getByRole('link', { name: 'Zaloguj się hasłem' }).click();
  await expect(page.locator('input[type="password"]')).toBeVisible();
  await expect(page).toHaveURL(/\/pl\/login$/);
});
