import { execFileSync } from 'node:child_process';
import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { freshAddress } from './addresses';
import { listTo, waitForEmail } from './mailpit';

/**
 * «Oceń» in «Historia» (owner, 28.11.2026): on the site's "Moje wizyty", a visit that took place
 * and has no review yet gets "Oceń" — it opens the visit's review form (the same one as from the
 * "Jak było?" e-mail). A visit more than 30 days ago gets none; once reviewed, the button goes.
 * Screenshots history-rate, history-rate-a.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `rate-owner-${run}@example.com`;
const CLIENT = `rate-client-${run}@example.com`;
const SALON = `Oceń Barber ${run}`;
const PHONE = { width: 390, height: 844 };

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/screenshots/${name}.png` });

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

/** Visits can't be booked in the past: book ahead, then move them back and mark them done. */
function tookPlace(appointmentId: string, daysAgo: number) {
  const url = (process.env.DATABASE_URL ?? '').replace(/\?.*$/, '');
  const shift = `interval '${daysAgo + 3} days'`;
  execFileSync('psql', [
    url,
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `UPDATE appointment SET status = 'completed', start_at = start_at - ${shift}, end_at = end_at - ${shift}, blocked_until = blocked_until - ${shift} WHERE id = '${appointmentId}'`,
  ]);
}

test('«Oceń» in «Historia» opens the review form of a visit without a review', async ({
  browser,
  request,
}) => {
  const ownerIp = freshAddress();
  await json(
    await request.post('/v1/auth/register', {
      headers: ownerIp,
      data: { email: OWNER, password: PASSWORD, name: 'Aleksander Owner' },
    }),
  );
  const mail = await waitForEmail(OWNER, /Potwierdź adres/);
  const verify = /token=([^\s&]+)/.exec(mail.text)?.[1];
  await json(
    await request.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(verify!) } }),
  );
  const login = await json<{ accessToken: string }>(
    await request.post('/v1/auth/login', {
      headers: ownerIp,
      data: { email: OWNER, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  const owner = { Authorization: `Bearer ${login.accessToken}` };
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', { headers: owner, data: { name: SALON } }),
  );
  const location = await json<{ id: string; slug: string }>(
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
  const staff = await json<{ id: string }>(
    await request.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Kasia', serviceIds: [service.id] },
    }),
  );
  await json(
    await request.put(`${base}/staff/${staff.id}/working-hours`, {
      headers: owner,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '08:00', end: '21:00' }],
        })),
      },
    }),
  );

  const clientIp = freshAddress();
  const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  let codes = 0;
  async function book(index: number): Promise<string> {
    const free = await json<{ slots: { start: string }[] }>(
      await request.get(`/v1/public/locations/${location.slug}/availability`, {
        headers: clientIp,
        params: { serviceId: service.id, staffId: staff.id, from: day, to: day },
      }),
    );
    const hold = await json<{ holdId: string; holdToken: string }>(
      await request.post(`/v1/public/locations/${location.slug}/holds`, {
        headers: clientIp,
        data: { serviceId: service.id, staffId: staff.id, start: free.slots[index]!.start },
      }),
    );
    await json(
      await request.post(`/v1/public/holds/${hold.holdId}/code`, {
        headers: clientIp,
        data: {
          holdToken: hold.holdToken,
          name: 'Piotr Zieliński',
          phone: '+48 600 300 201',
          email: CLIENT,
          locale: 'pl',
          acceptTerms: true,
        },
      }),
    );
    await expect
      .poll(
        async () =>
          (await listTo(CLIENT)).filter((m) => /Kod potwierdzenia/.test(m.Subject)).length,
      )
      .toBeGreaterThan(codes++);
    const codeMail = await waitForEmail(CLIENT, /Kod potwierdzenia/);
    const confirmed = await json<{ appointment: { id: string } }>(
      await request.post(`/v1/public/holds/${hold.holdId}/confirm`, {
        headers: clientIp,
        data: { holdToken: hold.holdToken, code: /\b(\d{6})\b/.exec(codeMail.text)![1] },
      }),
    );
    return confirmed.appointment.id;
  }
  // A visit 3 days ago (can be reviewed) and one 40 days ago (too late).
  const recent = await book(0);
  const old = await book(1);
  tookPlace(recent, 3);
  tookPlace(old, 40);

  const site = await browser.newContext({
    viewport: PHONE,
    isMobile: true,
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
    extraHTTPHeaders: clientIp,
  });
  try {
    const page = await site.newPage();
    await page.goto('/pl/c');
    const loginCode = /Kod logowania do Twoich wizyt/;
    await page.getByLabel('E-mail').fill(CLIENT);
    await page.getByRole('button', { name: 'Wyślij kod' }).click();
    await expect
      .poll(async () => (await listTo(CLIENT)).filter((m) => loginCode.test(m.Subject)).length)
      .toBeGreaterThan(0);
    const signIn = await waitForEmail(CLIENT, loginCode);
    await page.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(signIn.text)![1]!);
    await page.getByRole('button', { name: 'Zaloguj się' }).click();
    await page.getByRole('button', { name: 'Historia', exact: true }).click();
    // Only the recent visit can be rated.
    const rate = page.getByRole('link', { name: /^Oceń wizytę: Strzyżenie fade/ });
    await expect(rate).toHaveCount(1);
    await expect(rate).toHaveText('Oceń');
    await expect(rate).toHaveAttribute('href', `/pl/c/${recent}#review`);
    await shot(page, 'history-rate');

    await rate.click();
    await expect(page).toHaveURL(new RegExp(`/pl/c/${recent}#review$`));
    const form = page.getByRole('region', { name: 'Twoja opinia' });
    await expect(form.getByText('Jak oceniasz wizytę u Kasia?')).toBeVisible();
    await form.getByRole('radio', { name: '5 z 5' }).click();
    await form.getByLabel('Kilka słów (opcjonalnie)').fill('Bardzo dobrze.');
    await form.getByRole('button', { name: 'Wyślij opinię' }).click();
    await expect(form.getByText('Dziękujemy za opinię!')).toBeVisible();
    await shot(page, 'history-rate-a');

    // Back in «Historia»: the visit has its review, so no "Oceń" any more.
    await page.getByRole('link', { name: /Wszystkie moje wizyty/ }).click();
    await page.getByRole('button', { name: 'Historia', exact: true }).click();
    await expect(page.getByText(/Strzyżenie fade · Kasia/).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /^Oceń wizytę/ })).toHaveCount(0);
  } finally {
    await site.close();
  }
});
