import { execFileSync } from 'node:child_process';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

/**
 * «Napisz tylko do salonu» (owner, 28.11.2026): in the review form the client chooses between
 * «Udostępnij wszystkim» (default) and «Napisz tylko do salonu» — then a note says only the owner
 * and the manager will see it. A private review is not on the salon page and not in its stars;
 * the owner sees it in «Opinie» marked «Prywatna wiadomość»; the specialist (Kasia) does not see
 * it at all. The server checks are in apps/api/test/reviews.spec.ts.
 * Screenshots private-review-form, private-review-sent, private-review-owner, private-review-staff.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `private-owner-${run}@example.com`;
const KASIA = `private-kasia-${run}@example.com`;
const SALON = `Prywatne Opinie ${run}`;
const PHONE = { width: 390, height: 844 };
const SECRET = 'Czekałem 20 minut, proszę o lepszą organizację.';

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/screenshots/${name}.png` });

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
    await api.post('/v1/auth/verify-email', {
      headers: freshAddress(),
      data: { token: decodeURIComponent(token!) },
    }),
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
  await expect(page).toHaveURL(/\/pl\/app\/calendar/);
}

/** Visits can't be booked in the past: the visit is moved 4 days back and marked as it went. */
function tookPlace(appointmentId: string) {
  const url = (process.env.DATABASE_URL ?? '').replace(/\?.*$/, '');
  execFileSync('psql', [
    url,
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `UPDATE appointment SET status = 'completed', start_at = start_at - interval '4 days', end_at = end_at - interval '4 days', blocked_until = blocked_until - interval '4 days' WHERE id = '${appointmentId}';
     UPDATE appointment_access_token SET expires_at = now() + interval '7 days' WHERE appointment_id = '${appointmentId}'`,
  ]);
}

test('«Napisz tylko do salonu»: only the owner sees the private review', async ({
  browser,
  request,
}) => {
  const owner = await verifiedUser(request, OWNER, 'Aleksander Owner');
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', { headers: owner, data: { name: SALON } }),
  );
  const location = await json<{ id: string; slug: string; version: number }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: SALON,
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
        onlineBookingEnabled: true,
        bookingTerms: '# Regulamin\n\nWizyta jest bezpłatna do odwołania.',
        privacyPolicy: '# Prywatność\n\nAdministratorem danych jest salon.',
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
  await json(
    await request.put(`${base}/review-settings`, {
      headers: owner,
      data: { version: 0, enabled: true, requestHours: 2 },
    }),
  );
  const service = await json<{ id: string }>(
    await request.post(`${base}/services`, {
      headers: owner,
      data: { name: 'Strzyżenie fade', durationMinutes: 45, priceGrosze: 9000 },
    }),
  );
  const kasiaStaff = await json<{ id: string }>(
    await request.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Kasia', serviceIds: [service.id] },
    }),
  );
  await json(
    await request.put(`${base}/staff/${kasiaStaff.id}/working-hours`, {
      headers: owner,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '08:00', end: '21:00' }],
        })),
      },
    }),
  );
  // Kasia joins as "Specjalista" (the default level) with her own profile.
  await json(
    await request.post(`/v1/organizations/${org.id}/invitations`, {
      headers: owner,
      data: {
        email: KASIA,
        role: 'staff',
        locationIds: [location.id],
        staffMemberId: kasiaStaff.id,
      },
    }),
  );
  const invitation = await waitForEmail(KASIA, /Zaproszenie/);
  const inviteToken = /\/invite\/(\S+)/.exec(invitation.text)![1]!;
  const kasia = await verifiedUser(request, KASIA, 'Kasia Nowak');
  await json(await request.post(`/v1/invitations/${inviteToken}/accept`, { headers: kasia }));

  /** Books online as a client of its own address; returns the visit's link token. */
  async function book(index: number, email: string, name: string) {
    const ip = freshAddress();
    const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const free = await json<{ slots: { start: string }[] }>(
      await request.get(`/v1/public/locations/${location.slug}/availability`, {
        params: { serviceId: service.id, staffId: kasiaStaff.id, from: day, to: day },
      }),
    );
    const hold = await json<{ holdId: string; holdToken: string }>(
      await request.post(`/v1/public/locations/${location.slug}/holds`, {
        headers: ip,
        data: { serviceId: service.id, staffId: kasiaStaff.id, start: free.slots[index]!.start },
      }),
    );
    await json(
      await request.post(`/v1/public/holds/${hold.holdId}/code`, {
        headers: ip,
        data: {
          holdToken: hold.holdToken,
          name,
          phone: '+48600300400',
          email,
          locale: 'pl',
          acceptTerms: true,
        },
      }),
    );
    const mail = await waitForEmail(email, /Kod potwierdzenia/);
    const booked = await json<{ appointment: { id: string }; manageToken: string }>(
      await request.post(`/v1/public/holds/${hold.holdId}/confirm`, {
        headers: ip,
        data: { holdToken: hold.holdToken, code: /\b(\d{6})\b/.exec(mail.text)![1] },
      }),
    );
    tookPlace(booked.appointment.id);
    return booked.manageToken;
  }

  // A shared review, written through the API (as the app does).
  const marta = await book(0, `private-marta-${run}@example.com`, 'Marta Nowak');
  await json(
    await request.put(`/v1/public/appointments/${marta}/review`, {
      data: { rating: 5, text: 'Świetny fade!' },
    }),
  );

  // ── The client opens the visit link from the "Jak było?" email ─────────
  const piotr = await book(1, `private-piotr-${run}@example.com`, 'Piotr Zieliński');
  const phone = await browser.newContext({ viewport: PHONE, locale: 'pl-PL' });
  try {
    const page = await phone.newPage();
    await page.goto(`/pl/m/${piotr}#review`);
    const form = page.getByRole('region', { name: 'Twoja opinia' });
    await expect(form).toContainText('Jak oceniasz wizytę u Kasia?');
    const who = form.getByRole('group', { name: 'Kto zobaczy opinię?' });
    await expect(who.getByRole('radio', { name: 'Udostępnij wszystkim' })).toBeChecked();
    await expect(form.getByText(/Tę wiadomość zobaczy tylko/)).toHaveCount(0);
    await form.getByRole('radio', { name: '2 z 5' }).click();
    await form.getByLabel('Kilka słów (opcjonalnie)').fill(SECRET);
    await who.getByRole('radio', { name: 'Napisz tylko do salonu' }).check();
    const hint =
      'Tę wiadomość zobaczy tylko właściciel i menedżer salonu. Pomoże nam poprawić obsługę.';
    await expect(form.getByText(hint)).toBeVisible();
    await expect(
      who.getByRole('radio', { name: 'Napisz tylko do salonu' }),
    ).toHaveAccessibleDescription(hint);
    await shot(page, 'private-review-form');
    await form.getByRole('button', { name: 'Wyślij opinię' }).click();
    await expect(form.getByRole('status')).toHaveText('Dziękujemy za opinię!');
    await expect(form).toContainText(SECRET);
    await expect(form.getByText('🔒 Prywatna wiadomość')).toBeVisible();
    await shot(page, 'private-review-sent');
    // Changing the review keeps the choice.
    await form.getByRole('button', { name: 'Zmień opinię' }).click();
    await expect(who.getByRole('radio', { name: 'Napisz tylko do salonu' })).toBeChecked();

    // ── The salon page: only the shared review, its stars only ───────────
    await page.goto(`/pl/b/${location.slug}`);
    const reviews = page.locator('details.salon-reviews');
    await expect(reviews).toContainText('5,0 · opinie: 1');
    await reviews.locator('summary').click();
    await expect(reviews).toContainText('Świetny fade!');
    await expect(page.getByText(SECRET)).toHaveCount(0);
  } finally {
    await phone.close();
  }

  // ── The cabinet: the owner sees it marked; Kasia (Specjalista) does not ──
  const ownerContext = await browser.newContext({
    locale: 'pl-PL',
    extraHTTPHeaders: freshAddress(),
  });
  const kasiaContext = await browser.newContext({
    locale: 'pl-PL',
    extraHTTPHeaders: freshAddress(),
  });
  try {
    const cabinet = await ownerContext.newPage();
    await signIn(cabinet, OWNER);
    await cabinet.goto('/pl/app/reviews');
    const secretRow = cabinet.locator('li').filter({ hasText: SECRET });
    await expect(secretRow).toBeVisible();
    await expect(secretRow.getByText('🔒 Prywatna wiadomość')).toBeVisible();
    const sharedRow = cabinet.locator('li').filter({ hasText: 'Świetny fade!' });
    await expect(sharedRow).toBeVisible();
    await expect(sharedRow.getByText('Prywatna wiadomość')).toHaveCount(0);
    await shot(cabinet, 'private-review-owner');

    const staff = await kasiaContext.newPage();
    await signIn(staff, KASIA);
    await staff.goto('/pl/app/reviews');
    await expect(staff.getByText('Świetny fade!')).toBeVisible();
    await expect(staff.getByText(SECRET)).toHaveCount(0);
    await expect(staff.getByText('Prywatna wiadomość')).toHaveCount(0);
    await shot(staff, 'private-review-staff');
  } finally {
    await ownerContext.close();
    await kasiaContext.close();
  }
});
