import { openVisitsSignIn } from './client-tabs';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { openBusinessMenu, serveApp } from './mobile-app';
import { searchFor } from './salon-search';

/**
 * Task 165b: reviews after the visit. The salon switches reviews on; a client whose visit took
 * place opens the visit link (the "Jak było?" email opens it at #review), gives 5 stars with a
 * few words; the salon page shows the average, the specialists' averages and the reviews —
 * without the client's name. In the cabinet, "Opinie": the settings and the reviews with the
 * client's name. The same review in the client app's visit card (its web preview). Task 201:
 * the owner reads the reviews in the business app ("Opinie"), screenshot 201.
 * Screenshots 165b-1 … 165b-5. Task 211: the owner answers a review in the cabinet; the answer
 * shows on the salon page and under the client's own review (screenshots 211, 211-a, 211-b);
 * the client app shows it in the visit card (211c-a), the owner answers in the business app (211c).
 * Task 212: the salon page in the client app shows the reviews and answers (212, 212-a).
 * Task 380: "★ 4 (1)" shows only the four-star reviews, on the salon page (380) and in the
 * cabinet (380-a); task 381: the same chips in the business app (381) and on the salon page of the
 * client app (381-a). Task 382: "Bez odpowiedzi (n)" — the reviews still without the salon's
 * answer, in the cabinet (382) and in the business app (382-a). Task 383: the reviews of one
 * specialist, in the cabinet (383) and in the business app (383-a). Task 384: each specialist's stars
 * at the choice of specialist when booking (384) and in the team of the salon in the client app (384-a).
 * Task 385: "Pobierz CSV opinii" in the cabinet (385) and in the business app (385-a).
 * Task 420: the reviews of one service — Jan's visit was a beard trim (a service the salon has
 * since removed) — in the cabinet (420) and in the business app (420-a).
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `reviews-owner-${run}@example.com`;
const SALON = `Gestalt Opinie ${run}`;
const PHONE = { width: 390, height: 844 };
const OWNER_IP = freshAddress();

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/screenshots/${name}.png` });

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function verifiedUser(api: APIRequestContext, email: string, name: string) {
  await json(
    await api.post('/v1/auth/register', {
      headers: OWNER_IP,
      data: { email, password: PASSWORD, name },
    }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  expect(token, 'verification link').toBeTruthy();
  await json(
    await api.post('/v1/auth/verify-email', {
      headers: OWNER_IP,
      data: { token: decodeURIComponent(token!) },
    }),
  );
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: OWNER_IP,
      data: { email, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  return { Authorization: `Bearer ${login.accessToken}` };
}

/** Runs SQL on the test database (for what the API can't do: visits in the past). */
function sql(statement: string) {
  const url = (process.env.DATABASE_URL ?? '').replace(/\?.*$/, '');
  execFileSync('psql', [url, '-v', 'ON_ERROR_STOP=1', '-c', statement]);
}

/** Visits can't be booked in the past: the visit is moved 2 days back and marked as it went. */
function tookPlace(appointmentId: string) {
  sql(
    `UPDATE appointment SET status = 'completed', start_at = start_at - interval '4 days', end_at = end_at - interval '4 days', blocked_until = blocked_until - interval '4 days' WHERE id = '${appointmentId}';
     UPDATE appointment_access_token SET expires_at = now() + interval '7 days' WHERE appointment_id = '${appointmentId}'`,
  );
}

test('a client reviews the visit; the salon page shows the reviews', async ({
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
        name: SALON,
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
  await json(
    await request.patch(base, {
      headers: owner,
      data: {
        version: location.version,
        onlineBookingEnabled: true,
        bookingTerms: '# Regulamin\n\nWizyta jest bezpłatna do odwołania.',
        privacyPolicy: '# Polityka prywatności\n\nAdministratorem danych jest GESTALT.',
      },
    }),
  );
  const service = await json<{ id: string }>(
    await request.post(`${base}/services`, {
      headers: owner,
      data: { name: 'Strzyżenie fade', durationMinutes: 45, priceGrosze: 9000 },
    }),
  );
  const staff: Record<string, string> = {};
  for (const name of ['Ilya', 'Nazar']) {
    const s = await json<{ id: string }>(
      await request.post(`${base}/staff`, {
        headers: owner,
        data: { displayName: name, serviceIds: [service.id] },
      }),
    );
    await json(
      await request.put(`${base}/staff/${s.id}/working-hours`, {
        headers: owner,
        data: {
          days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
            weekday,
            intervals: [{ start: '09:00', end: '18:00' }],
          })),
        },
      }),
    );
    staff[name] = s.id;
  }
  const phone = await browser.newContext({ viewport: PHONE, locale: 'pl-PL' });
  const page = await phone.newPage();
  await page.goto(`/pl/b/${location.slug}`);
  await expect(page.getByText('Salon wyłączył opinie', { exact: true })).toBeVisible();
  const settings = await json<{ enabled: boolean; version: number }>(
    await request.put(`${base}/review-settings`, {
      headers: owner,
      data: { version: 0, enabled: true, requestHours: 2 },
    }),
  );
  expect(settings).toMatchObject({ enabled: true, version: 1 });

  /** Books online as a client of its own address; returns the visit id and its link token. */
  async function book(staffName: string, email: string, name: string) {
    const ip = freshAddress();
    const from = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const to = new Date(Date.now() + 6 * 86_400_000).toISOString().slice(0, 10);
    const free = await json<{ slots: { start: string }[] }>(
      await request.get(`/v1/public/locations/${location.slug}/availability`, {
        params: { serviceId: service.id, staffId: staff[staffName]!, from, to },
      }),
    );
    const hold = await json<{ holdId: string; holdToken: string }>(
      await request.post(`/v1/public/locations/${location.slug}/holds`, {
        headers: ip,
        data: { serviceId: service.id, staffId: staff[staffName], start: free.slots[0]!.start },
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

  // Two earlier reviews, written through the API (as the app does).
  const marta = await book('Ilya', `reviews-marta-${run}@example.com`, 'Marta Nowak');
  await json(
    await request.put(`/v1/public/appointments/${marta}/review`, {
      data: { rating: 5, text: 'Najlepszy fade w Warszawie. Polecam!' },
    }),
  );
  const jan = await book('Nazar', `reviews-jan-${run}@example.com`, 'Jan Kowalski');
  await json(await request.put(`/v1/public/appointments/${jan}/review`, { data: { rating: 4 } }));

  // ── The client opens the visit link from the "Jak było?" email ─────────
  const piotr = await book('Ilya', `reviews-piotr-${run}@example.com`, 'Piotr Zieliński');
  await page.goto(`/pl/m/${piotr}#review`);
  const form = page.getByRole('region', { name: 'Twoja opinia' });
  await expect(form).toBeVisible();
  await expect(form).toContainText('Jak oceniasz wizytę u Ilya?');
  const send = form.getByRole('button', { name: 'Wyślij opinię' });
  // Task 684: sending without a star says "Wybierz ocenę." under the stars (not a silently
  // switched-off button), and the focus goes to the stars.
  await send.click();
  await expect(form.locator('.field-error')).toHaveText('Wybierz ocenę.');
  await expect(form.getByRole('radiogroup', { name: 'Ocena' })).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await expect(form.getByRole('radio', { name: '1 z 5' })).toBeFocused();
  await shot(page, '684-review-rating-required');
  await form.getByRole('radio', { name: '5 z 5' }).click();
  await expect(form.locator('.field-error')).toHaveCount(0);
  await form.getByLabel('Kilka słów (opcjonalnie)').fill('Szybko i dokładnie, miła atmosfera.');
  await shot(page, '165b-1-review-form');
  // Task 772 (owner's rule: errors where the action is): a refusal that is not about the stars or
  // the text is said under "Wyślij opinię"; what was written stays.
  await page.route('**/review', (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        })
      : route.fallback(),
  );
  await send.click();
  await expect(form.locator('#review-send-error')).toHaveText('Zbyt wiele prób. Odczekaj chwilę.');
  await expect(send).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(form.locator('.alert')).toHaveCount(0);
  await expect(form.getByLabel('Kilka słów (opcjonalnie)')).toHaveValue(
    'Szybko i dokładnie, miła atmosfera.',
  );
  await shot(page, '772-review-send-error');
  await page.unrouteAll({ behavior: 'wait' });
  await send.click();
  await expect(form.getByRole('status')).toHaveText('Dziękujemy za opinię!');
  await expect(form).toContainText('Szybko i dokładnie, miła atmosfera.');
  await expect(form.getByRole('button', { name: 'Zmień opinię' })).toBeVisible();
  await shot(page, '165b-2-review-sent');
  // Task 598: keyboard focus follows the swap — "Zmień opinię" after sending, the chosen star
  // when the form opens again.
  await expect(form.getByRole('button', { name: 'Zmień opinię' })).toBeFocused();
  await form.getByRole('button', { name: 'Zmień opinię' }).click();
  await expect(form.getByRole('radio', { name: '5 z 5' })).toBeFocused();

  // ── The salon page: average, specialists, reviews without names ───────
  await page.goto(`/pl/b/${location.slug}`);
  const reviews = page.locator('details.salon-reviews');
  await expect(reviews).toContainText('4,7 · opinie: 3');
  await reviews.locator('summary').click();
  await expect(reviews.getByRole('button', { name: /Ilya ★ 5,0 \(2\)/ })).toBeVisible();
  await expect(reviews.getByRole('button', { name: /Nazar ★ 4,0 \(1\)/ })).toBeVisible();
  await expect(reviews).toContainText('Najlepszy fade w Warszawie. Polecam!');
  await expect(reviews).not.toContainText('Marta');
  await shot(page, '165b-3-salon-reviews');
  // Task 380: only the four-star review.
  await expect(reviews.getByRole('button', { name: '★ 5 (2)' })).toBeVisible();
  await reviews.getByRole('button', { name: '★ 4 (1)' }).click();
  await expect(reviews.getByRole('button', { name: '★ 4 (1)' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(reviews.locator('.review-list > li')).toHaveCount(1);
  await expect(reviews.locator('.review-list')).toContainText('Nazar');
  await shot(page, '380-salon-reviews-stars');
  // Task 803: a refused "Pokaż więcej" is said under the button, the reviews shown stay; the
  // next answer adds the older ones. Three reviews fit one page, so the page is told there are more.
  let olderAnswer: 'refuse' | 'empty' = 'refuse';
  const reviewsUrl = (url: URL) => url.pathname.endsWith(`/locations/${location.slug}/reviews`);
  await page.route(reviewsUrl, async (route) => {
    if (new URL(route.request().url()).searchParams.has('before')) {
      if (olderAnswer === 'refuse') {
        await route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        });
      } else {
        await route.fulfill({ json: { enabled: true, items: [], nextBefore: null } });
      }
      return;
    }
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), nextBefore: '2020-01-01T00:00:00.000Z' },
    });
  });
  await reviews.getByRole('button', { name: 'Wszystkie oceny' }).click();
  await expect(reviews.locator('.review-list > li')).toHaveCount(3);
  const moreReviews = reviews.getByRole('button', { name: 'Pokaż więcej' });
  await moreReviews.click();
  await expect(page.locator('#salon-reviews-more-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(moreReviews).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(reviews.locator('.review-list > li')).toHaveCount(3);
  await moreReviews.scrollIntoViewIfNeeded();
  await shot(page, '803-salon-reviews-more-error');
  olderAnswer = 'empty';
  await moreReviews.click();
  await expect(moreReviews).toHaveCount(0);
  await expect(page.locator('#salon-reviews-more-error')).toHaveCount(0);
  await expect(reviews.locator('.review-list > li')).toHaveCount(3);
  await page.unroute(reviewsUrl);
  await reviews.getByRole('button', { name: /Nazar/ }).click();
  await expect(reviews.locator('.review-list > li')).toHaveCount(1);
  // Task 384: the stars of each specialist when the client chooses one.
  await page
    .getByRole('button', { name: /Strzyżenie fade/ })
    .first()
    .click();
  await expect(page.locator('.staff-rating')).toHaveText([
    '★ 5,0 · opinie: 2',
    '★ 4,0 · opinie: 1',
  ]);
  await shot(page, '384-booking-staff-stars');
  await phone.close();

  // ── The cabinet: "Opinie" with the settings and the client names ──────
  const desk = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
    extraHTTPHeaders: OWNER_IP,
  });
  const cabinet = await desk.newPage();
  await cabinet.goto('/pl/login');
  await cabinet.getByLabel('E-mail').fill(OWNER);
  await cabinet.getByLabel('Hasło').fill(PASSWORD);
  await cabinet.getByRole('button', { name: 'Zaloguj się' }).click();
  await cabinet.waitForURL(/\/pl\/app\/calendar/);
  // «Mój salon» → «Marketing» → tab (owner 28.11.2026).
  await cabinet.getByRole('link', { name: 'Marketing' }).first().click();
  await cabinet.locator('.section-tabs').getByRole('link', { name: 'Opinie' }).click();
  await cabinet.waitForURL(/\/pl\/app\/reviews$/);
  const settingsForm = cabinet.getByRole('form', { name: 'Ustawienia opinii' });
  await expect(settingsForm.getByLabel('Zbieraj opinie po wizycie')).toBeChecked();
  await settingsForm.getByLabel('Poproś o opinię po').selectOption('3');
  // Task 747 (owner's rule: errors where the action is): a refused "Zapisz" is said under it.
  await cabinet.route('**/review-settings', (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        })
      : route.fallback(),
  );
  const saveSettings = settingsForm.getByRole('button', { name: 'Zapisz' });
  await saveSettings.click();
  await expect(settingsForm.locator('#review-settings-save-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(saveSettings).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(cabinet.locator('.alert')).toHaveCount(0);
  await shot(cabinet, '747-review-settings-save-error');
  await cabinet.unrouteAll({ behavior: 'wait' });
  await saveSettings.click();
  await expect(settingsForm.getByRole('status')).toHaveText('Zapisano.');
  await expect(settingsForm.locator('#review-settings-save-error')).toHaveCount(0);
  const list = cabinet.getByRole('region', { name: 'Opinie' });
  await expect(list).toContainText('4,7 · opinie: 3');
  await expect(list.locator('.list-row').first()).toContainText('Piotr Zieliński');
  await expect(list).toContainText('Marta Nowak');
  await shot(cabinet, '165b-4-cabinet-reviews');
  // Task 380: the salon looks only at the four-star reviews.
  await list.getByRole('button', { name: '★ 4 (1)' }).click();
  await expect(list.locator('.list-row')).toHaveCount(1);
  await expect(list.locator('.list-row')).toContainText('Jan Kowalski');
  await shot(cabinet, '380-a-cabinet-reviews-stars');
  await list.getByRole('button', { name: 'Wszystkie oceny' }).click();
  await expect(list.locator('.list-row')).toHaveCount(3);
  // Task 382: none of them has an answer yet.
  const waiting = list.getByRole('button', { name: 'Bez odpowiedzi (3)' });
  await waiting.click();
  await expect(waiting).toHaveAttribute('aria-pressed', 'true');
  await expect(list.locator('.list-row')).toHaveCount(3);
  await shot(cabinet, '382-cabinet-unanswered');
  await waiting.click();
  await expect(waiting).toHaveAttribute('aria-pressed', 'false');
  // Task 383: only Nazar's reviews.
  await list.getByRole('button', { name: 'Nazar ★ 4,0 (1)' }).click();
  await expect(list.locator('.list-row')).toHaveCount(1);
  await expect(list.locator('.list-row')).toContainText('Jan Kowalski');
  await shot(cabinet, '383-cabinet-reviews-specialist');
  await list.getByRole('button', { name: 'Wszyscy', exact: true }).click();
  await expect(list.locator('.list-row')).toHaveCount(3);
  // Task 420: Jan's visit was a beard trim, a service the salon no longer offers.
  sql(
    `INSERT INTO service (id, location_id, name, duration_minutes, price_grosze, active, updated_at)
       VALUES (gen_random_uuid(), '${location.id}', 'Broda', 30, 5000, false, now());
     UPDATE appointment SET service_id = (SELECT id FROM service WHERE location_id = '${location.id}' AND name = 'Broda')
       WHERE id = (SELECT appointment_id FROM visit_review WHERE location_id = '${location.id}' AND rating = 4)`,
  );
  await cabinet.reload();
  await list.getByRole('button', { name: 'Broda ★ 4,0 (1)' }).click();
  await expect(list.locator('.list-row')).toHaveCount(1);
  await expect(list.locator('.list-row')).toContainText('Jan Kowalski');
  await expect(list.locator('.list-row')).toContainText('Nazar · Broda');
  await shot(cabinet, '420-cabinet-reviews-service');
  await list.getByRole('button', { name: 'Wszystkie usługi' }).click();
  await expect(list.locator('.list-row')).toHaveCount(3);
  await expect(list.getByRole('button', { name: 'Strzyżenie fade ★ 5,0 (2)' })).toBeVisible();
  // Task 385: the reviews as a file for the owner.
  const csvButton = list.getByRole('button', { name: 'Pobierz CSV opinii' });
  const [reviewsCsv] = await Promise.all([cabinet.waitForEvent('download'), csvButton.click()]);
  expect(reviewsCsv.suggestedFilename()).toMatch(/^opinie-\d{4}-\d{2}-\d{2}\.csv$/);
  const reviewsText = await readFile((await reviewsCsv.path())!, 'utf8');
  expect(reviewsText).toContain('"Data opinii";"Ocena";"Specjalista"');
  expect(reviewsText).toContain('"Najlepszy fade w Warszawie. Polecam!"');
  expect(reviewsText).toContain('"Marta Nowak"');
  expect(reviewsText.split('\r\n')[0]).toMatch(/;"Prywatna"$/);
  await shot(cabinet, '385-cabinet-reviews-csv');
  // Task 731 (owner's rule: errors where the action is): a failed file is said under
  // "Pobierz CSV opinii", not as a line above the list.
  await cabinet.route('**/reviews/export.csv*', (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } }),
  );
  await csvButton.click();
  await expect(list.locator('#reviews-csv-error')).toHaveText('Zbyt wiele prób. Odczekaj chwilę.');
  await expect(csvButton).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(cabinet.locator('.alert')).toHaveCount(0);
  await shot(cabinet, '731-cabinet-reviews-csv-error');
  await cabinet.unrouteAll({ behavior: 'wait' });
  const saved = await json<{ requestHours: number; version: number }>(
    await request.get(`${base}/review-settings`, { headers: owner }),
  );
  expect(saved).toMatchObject({ requestHours: 3, version: 2 });

  // ── Task 211: the owner answers Marta's review; the salon page and Marta see it ──
  const martaRow = list.locator('.list-row').filter({ hasText: 'Marta Nowak' });
  await martaRow.getByRole('button', { name: 'Odpowiedz' }).click();
  const replyForm = martaRow.getByRole('form', { name: 'Odpowiedź salonu' });
  // Task 681: an answer of only spaces is said under the field (not a silently switched-off button).
  const replyField = replyForm.getByRole('textbox', { name: /^Odpowiedź salonu/ });
  await replyField.fill('   ');
  await replyForm.getByRole('button', { name: 'Opublikuj odpowiedź' }).click();
  await expect(replyForm.locator('.field-error')).toHaveText('Uzupełnij to pole.');
  await expect(replyField).toHaveAttribute('aria-invalid', 'true');
  await expect(replyField).toBeFocused();
  await shot(cabinet, '681-review-reply-required');
  await replyField.fill('Dziękujemy, Marta! Do zobaczenia u Ilyi.');
  await expect(replyForm.locator('.field-error')).toHaveCount(0);
  await shot(cabinet, '211-cabinet-reply-form');
  // Task 747: a refused "Opublikuj odpowiedź" is said under the buttons, the answer stays typed.
  await cabinet.route('**/reviews/*/reply', (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        })
      : route.fallback(),
  );
  const publish = replyForm.getByRole('button', { name: 'Opublikuj odpowiedź' });
  await publish.click();
  await expect(replyForm.locator('.field-error')).toHaveText('Zbyt wiele prób. Odczekaj chwilę.');
  await expect(publish).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(replyField).toHaveValue('Dziękujemy, Marta! Do zobaczenia u Ilyi.');
  await expect(cabinet.locator('.alert')).toHaveCount(0);
  await shot(cabinet, '747-review-reply-error');
  await cabinet.unrouteAll({ behavior: 'wait' });
  await publish.click();
  const answer = martaRow.locator('.review-reply');
  await expect(answer).toContainText('Dziękujemy, Marta! Do zobaczenia u Ilyi.');
  await expect(martaRow.getByRole('button', { name: 'Zmień odpowiedź' })).toBeVisible();
  await expect(martaRow.getByRole('button', { name: 'Usuń odpowiedź' })).toBeVisible();
  await shot(cabinet, '211-cabinet-reply');

  await cabinet.goto(`/pl/b/${location.slug}`);
  const publicReviews = cabinet.locator('details.salon-reviews');
  await publicReviews.locator('summary').click();
  await expect(publicReviews.locator('.review-reply')).toContainText('Odpowiedź salonu');
  await expect(publicReviews.locator('.review-reply')).toContainText(
    'Dziękujemy, Marta! Do zobaczenia u Ilyi.',
  );
  await shot(cabinet, '211-a-salon-page-reply');
  await desk.close();

  const martaPhone = await browser.newContext({ viewport: PHONE, locale: 'pl-PL' });
  const martaPage = await martaPhone.newPage();
  await martaPage.goto(`/pl/m/${marta}#review`);
  const martaReview = martaPage.getByRole('region', { name: 'Twoja opinia' });
  await expect(martaReview).toContainText('Najlepszy fade w Warszawie. Polecam!');
  await expect(martaReview.locator('.review-reply')).toContainText(
    'Dziękujemy, Marta! Do zobaczenia u Ilyi.',
  );
  await shot(martaPage, '211-b-client-sees-reply');
  await martaPhone.close();

  // ── The client app: "Twoja opinia" in the visit card ──────────────────
  const OLA = `reviews-ola-${run}@example.com`;
  await book('Nazar', OLA, 'Ola Wiśniewska');
  const clientApp = await serveApp('mobile-client');
  const appContext = await browser.newContext({ viewport: PHONE, locale: 'pl-PL', isMobile: true });
  try {
    const app = await appContext.newPage();
    await app.goto(clientApp.url);
    await openVisitsSignIn(app);
    await app.getByLabel('E-mail', { exact: true }).fill(OLA);
    await app.getByRole('button', { name: 'Wyślij kod' }).click();
    const appMail = await waitForEmail(OLA, /Kod logowania/);
    await app.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(appMail.text)![1]!);
    await app.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(app.getByRole('tab', { name: 'Nadchodzące', selected: true })).toBeVisible();
    await expect(app.getByText(`Zalogowano jako ${OLA}`)).toHaveCount(0);
    await app.getByRole('tab', { name: 'Minione' }).click();
    await app
      .getByRole('button', { name: new RegExp(`Strzyżenie fade, ${SALON}`) })
      .first()
      .click();
    const card = app.getByRole('region', { name: 'Twoja opinia' });
    await expect(app.getByRole('heading', { name: 'Jak oceniasz wizytę u Nazar?' })).toBeVisible();
    await card.getByRole('radio', { name: '4 z 5' }).click();
    await card.getByLabel('Kilka słów (opcjonalnie)').fill('Dobra broda, polecam.');
    await card.getByRole('button', { name: 'Wyślij opinię' }).click();
    await expect(card.getByText('Dziękujemy za opinię!')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Zmień opinię' })).toBeVisible();
    await shot(app, '165b-5-app-review');

    // Task 211: the salon answers Ola's review; she sees it when she opens the visit again.
    const salonList = await json<{ items: { id: string; text: string | null }[] }>(
      await request.get(`${base}/reviews`, { headers: owner }),
    );
    const olaReview = salonList.items.find((x) => x.text === 'Dobra broda, polecam.')!;
    await json(
      await request.put(`${base}/reviews/${olaReview.id}/reply`, {
        headers: owner,
        data: { text: 'Dziękujemy, Ola! Broda to nasza specjalność.' },
      }),
    );
    await app.getByRole('button', { name: '‹ Wróć' }).click();
    await app.getByRole('tab', { name: 'Minione' }).click();
    await app
      .getByRole('button', { name: new RegExp(`Strzyżenie fade, ${SALON}`) })
      .first()
      .click();
    const answered = app.getByRole('region', { name: 'Twoja opinia' });
    await expect(answered.getByText('Dziękujemy, Ola! Broda to nasza specjalność.')).toBeVisible();
    await expect(answered.getByText('Odpowiedź salonu', { exact: true })).toBeVisible();
    await shot(app, '211c-a-app-client-reply');

    // Task 212: the salon page in the client app — the average, specialists' chips, the
    // reviews with the salon's answers; no sign-in.
    const guest = await browser.newContext({ viewport: PHONE, locale: 'pl-PL', isMobile: true });
    try {
      const look = await guest.newPage();
      await look.goto(clientApp.url);
      await look.getByRole('button', { name: 'Szukaj salonów i usług', exact: true }).click();
      await searchFor(look.getByLabel('Czego szukasz? Usługa, salon, miasto lub ulica'), SALON);
      await look
        .getByRole('article', { name: SALON })
        .getByRole('button', { name: 'Zobacz salon' })
        .click();
      const opinions = look.getByRole('region', { name: 'Opinie' });
      await expect(opinions).toContainText('★ 4,5 · opinie: 4');
      await expect(opinions).toContainText('Najlepszy fade w Warszawie. Polecam!');
      await expect(opinions).toContainText('Dziękujemy, Marta! Do zobaczenia u Ilyi.');
      await expect(opinions).not.toContainText('Marta Nowak');
      await opinions.scrollIntoViewIfNeeded();
      await shot(look, '212-app-salon-reviews');
      // Task 384: the stars of each specialist in the team.
      await look.getByRole('tab', { name: 'Zespół', exact: true }).click();
      const ilyaStars = look.getByText('★ 5,0 (2)', { exact: true });
      await expect(ilyaStars).toBeVisible();
      await expect(look.getByText('★ 4,0 (2)', { exact: true })).toBeVisible();
      await ilyaStars.scrollIntoViewIfNeeded();
      await shot(look, '384-a-app-team-stars');
      await look.getByRole('tab', { name: 'Opinie', exact: true }).click();
      await opinions.scrollIntoViewIfNeeded();
      // Task 381: only the four-star reviews.
      await opinions.getByRole('radio', { name: '★ 4 (2)' }).click();
      await expect(opinions.getByText('Dobra broda, polecam.')).toBeVisible();
      await expect(opinions.getByText('Najlepszy fade w Warszawie. Polecam!')).toHaveCount(0);
      await shot(look, '381-a-app-salon-reviews-stars');
      await opinions.getByRole('radio', { name: 'Wszystkie oceny' }).click();
      await expect(opinions.getByText('Najlepszy fade w Warszawie. Polecam!')).toBeVisible();
      await opinions.getByRole('radio', { name: /^Nazar ★ 4,0 \(2\)$/ }).click();
      await expect(opinions.getByText('Dobra broda, polecam.')).toBeVisible();
      await expect(opinions.getByText('Najlepszy fade w Warszawie. Polecam!')).toHaveCount(0);
      await shot(look, '212-a-app-salon-reviews-nazar');
    } finally {
      await guest.close();
    }
  } finally {
    await appContext.close();
    clientApp.server.close();
  }
  const after = await json<{ count: number }>(
    await request.get(`/v1/public/locations/${location.slug}/reviews`),
  );
  expect(after.count).toBe(4);

  // ── Task 201: "Opinie" in the business app — the owner reads them on the phone ──
  const businessApp = await serveApp('mobile-business');
  const ownerPhone = await browser.newContext({
    viewport: PHONE,
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
    isMobile: true,
  });
  try {
    const app = await ownerPhone.newPage();
    await app.goto(businessApp.url);
    await app.getByLabel('E-mail lub telefon').fill(OWNER);
    await app.getByRole('button', { name: 'Wyślij kod' }).click();
    const code = await waitForEmail(OWNER, /Kod logowania do aplikacji salonu/);
    await app.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(code.text)![1]!);
    await app.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(app.getByRole('button', { name: 'Dziś' })).toBeVisible();
    await openBusinessMenu(app, 'Opinie');
    await expect(app.getByRole('heading', { name: 'Opinie', exact: true })).toBeVisible();
    await expect(app.getByText('★ 4,5 · opinie: 4')).toBeVisible();
    await expect(app.getByText('Dobra broda, polecam.')).toBeVisible();
    await expect(app.getByText(/^Ola Wiśniewska · Strzyżenie fade u Nazar · /)).toBeVisible();
    await expect(app.getByText('Najlepszy fade w Warszawie. Polecam!')).toBeVisible();
    await shot(app, '201-app-reviews');
    // Task 381: the owner looks only at the four-star reviews.
    await app.getByRole('button', { name: 'Opcje opinii' }).click();
    await app.getByRole('button', { name: '★ 4 (2)' }).click();
    await expect(app.getByText('Dobra broda, polecam.')).toBeVisible();
    await expect(app.getByText('Najlepszy fade w Warszawie. Polecam!')).toHaveCount(0);
    await shot(app, '381-app-reviews-stars');
    await app.getByRole('button', { name: 'Wszystkie oceny' }).click();
    await expect(app.getByText('Najlepszy fade w Warszawie. Polecam!')).toBeVisible();
    // Task 382: two reviews still wait for an answer (Marta's and Ola's have one).
    const waitingApp = app.getByRole('button', { name: 'Bez odpowiedzi (2)' });
    await waitingApp.click();
    await expect(app.getByRole('button', { name: 'Zmień odpowiedź' })).toHaveCount(0);
    await expect(app.getByRole('button', { name: 'Odpowiedz', exact: true })).toHaveCount(2);
    await shot(app, '382-a-app-unanswered');
    await waitingApp.click();
    await expect(app.getByRole('button', { name: 'Zmień odpowiedź' })).toHaveCount(2);
    // Task 383: only Nazar's reviews on the phone.
    await app.getByRole('button', { name: 'Nazar ★ 4,0 (2)' }).click();
    await expect(app.getByText('Dobra broda, polecam.')).toBeVisible();
    await expect(app.getByText('Najlepszy fade w Warszawie. Polecam!')).toHaveCount(0);
    await shot(app, '383-a-app-reviews-specialist');
    await app.getByRole('button', { name: 'Wszyscy', exact: true }).click();
    // Task 420: only the reviews of the beard trims.
    await app.getByRole('button', { name: 'Broda ★ 4,0 (1)' }).click();
    await expect(app.getByText(/^Jan Kowalski · Broda u Nazar · /)).toBeVisible();
    await expect(app.getByText('Dobra broda, polecam.')).toHaveCount(0);
    await expect(app.getByText('Najlepszy fade w Warszawie. Polecam!')).toHaveCount(0);
    await shot(app, '420-a-app-reviews-service');
    await app.getByRole('button', { name: 'Wszystkie usługi' }).click();
    await expect(app.getByText('Najlepszy fade w Warszawie. Polecam!')).toBeVisible();
    // Task 385: the reviews as a file on the phone (in the browser preview — a download).
    const appCsvButton = app.getByRole('button', { name: 'Pobierz CSV opinii' });
    const [appCsv] = await Promise.all([app.waitForEvent('download'), appCsvButton.click()]);
    const appCsvText = await readFile((await appCsv.path())!, 'utf8');
    expect(appCsvText).toContain('"Dobra broda, polecam."');
    await shot(app, '385-a-app-reviews-csv');
    await expect(app.getByText('Najlepszy fade w Warszawie. Polecam!')).toBeVisible();

    // Task 211: the owner answers a review on the phone (Piotr's — the newest without an answer).
    await expect(app.getByRole('button', { name: 'Zmień odpowiedź' })).toHaveCount(2);
    await app.getByRole('button', { name: 'Odpowiedz', exact: true }).first().click();
    await app
      .getByRole('textbox', { name: 'Odpowiedź salonu' })
      .fill('Dziękujemy, Piotr! Zapraszamy ponownie.');
    await app.getByRole('button', { name: 'Opublikuj odpowiedź' }).click();
    await expect(app.getByText('Dziękujemy, Piotr! Zapraszamy ponownie.')).toBeVisible();
    await expect(app.getByRole('button', { name: 'Zmień odpowiedź' })).toHaveCount(3);
    await shot(app, '211c-app-owner-reply');
  } finally {
    await ownerPhone.close();
    businessApp.server.close();
  }
});
