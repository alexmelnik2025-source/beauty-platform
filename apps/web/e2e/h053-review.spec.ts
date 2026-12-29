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

const largeText = { content: 'html {font-size:200% !important}' };
const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `h053-owner-${run}@example.com`;
const SALON = `Opinie H053 ${run}`;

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

function completeVisit(id: string) {
  const url = (process.env.DATABASE_URL ?? '').split('?')[0]!;
  if (!new URL(url).pathname.endsWith('_e2e')) throw new Error('Use an isolated e2e database');
  execFileSync('psql', [url, '-X', '-v', 'ON_ERROR_STOP=1', '-v', 'visit=' + id], {
    input: `UPDATE appointment SET status = 'completed',
      start_at = start_at - interval '4 days', end_at = end_at - interval '4 days',
      blocked_until = blocked_until - interval '4 days' WHERE id = :'visit';`,
  });
}

async function prepareVisit(request: APIRequestContext) {
  const owner = await verifiedUser(request, OWNER, 'Aleksander Owner');
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', {
      headers: owner,
      data: { name: SALON, country: 'PL' },
    }),
  );
  const location = await json<{ id: string; slug: string; version: number }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: SALON,
        country: 'PL',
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
  const email = `h053-client-${run}@example.com`;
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
      data: { serviceId: service.id, staffId: kasiaStaff.id, start: free.slots[0]!.start },
    }),
  );
  await json(
    await request.post(`/v1/public/holds/${hold.holdId}/code`, {
      headers: ip,
      data: {
        holdToken: hold.holdToken,
        name: 'Anna Nowak',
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
  return { ...booked, slug: location.slug, base, owner };
}

test('H053: only a visit that took place can be reviewed and editing keeps the salon reply', async ({
  page,
  browser,
  request,
}) => {
  const { appointment, manageToken, slug, base, owner } = await prepareVisit(request);
  const review = `/v1/public/appointments/${manageToken}/review`;
  const data = { rating: 4, text: 'Przed wizytą' };
  expect(
    (await request.put('/v1/public/appointments/missing-visit/review', { data })).status(),
  ).toBe(404);
  const early = await request.put(review, { data });
  expect(early.status()).toBe(409);
  expect(await early.json()).toMatchObject({ error: { code: 'REVIEW_NOT_POSSIBLE' } });
  expect(await json(await request.get(`${base}/reviews`, { headers: owner }))).toMatchObject({
    count: 0,
    items: [],
  });

  completeVisit(appointment.id);
  const original = 'Dobre strzyżenie';
  const reply = 'Dziękujemy za wizytę!';
  const edited = 'Świetny efekt po umyciu';
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(`/pl/m/${manageToken}#review`);
  await page.addStyleTag(largeText);
  const form = page.getByRole('region', { name: 'Twoja opinia' });
  const text = form.getByLabel('Kilka słów (opcjonalnie)');
  const send = form.getByRole('button', { name: 'Wyślij opinię' });
  await form.getByRole('radio', { name: '4 z 5' }).click();
  await text.fill(original);
  await send.click();
  await expect(form).toContainText(original);

  const salon = await browser.newContext({
    extraHTTPHeaders: freshAddress(),
    viewport: { width: 320, height: 800 },
  });
  try {
    const desk = await salon.newPage();
    await signIn(desk, OWNER);
    await desk.goto('/pl/app/reviews');
    await desk.addStyleTag(largeText);
    const list = desk.getByRole('region', { name: 'Opinie' });
    const row = list.locator('.list-row');
    await expect(list).toContainText('4,0 · opinie: 1');
    await expect(row).toContainText(original);
    await row.getByRole('button', { name: 'Odpowiedz' }).click();
    await row.getByRole('textbox', { name: /^Odpowiedź salonu/ }).fill(reply);
    await row.getByRole('button', { name: 'Opublikuj odpowiedź' }).click();
    await expect(row.locator('.review-reply')).toContainText(reply);

    await page.reload();
    await page.addStyleTag(largeText);
    await expect(form).toContainText(reply);
    await form.getByRole('button', { name: 'Zmień opinię' }).click();
    await expect(text).toHaveValue(original);
    await expect(form.getByRole('radio', { name: '4 z 5' })).toBeChecked();
    await form.getByRole('radio', { name: '5 z 5' }).click();
    await text.fill(edited);
    await send.click();
    await expect(form).toContainText(edited);
    await expect(form).toContainText(reply);

    await desk.reload();
    await desk.addStyleTag(largeText);
    await expect(list).toContainText('5,0 · opinie: 1');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(edited);
    await expect(row).not.toContainText(original);
    await expect(row.locator('.review-reply')).toContainText(reply);
  } finally {
    await salon.close();
  }
  await page.goto(`/pl/b/${slug}`);
  await page.addStyleTag(largeText);
  const reviews = page.locator('details.salon-reviews');
  await expect(reviews).toContainText('5,0 · opinie: 1');
  await reviews.locator('summary').click();
  const published = reviews.locator('.review-list > li');
  await expect(published).toHaveCount(1);
  await expect(published).toContainText(edited);
  await expect(published).toContainText(reply);
  await expect(published).not.toContainText(original);
});
