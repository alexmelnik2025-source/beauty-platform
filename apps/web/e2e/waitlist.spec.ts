import { windowControls } from './waitlist-window-controls';
import { openClientTab } from './client-tabs';
import { stepCalendarDay } from './calendar-day-navigation';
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
 * Task 50: a full day on the booking page — "Powiadom mnie, gdy zwolni się termin". The client
 * joins the waiting list, gets the email with the link, opens it and leaves the list.
 * (That a freed time is emailed once is covered by apps/api/test/waitlist.spec.ts.)
 * Task 50c: the owner sees both waiting clients in the cabinet and removes one.
 * Task 51: in the client app a signed-in client joins the list for the full day, sees it in
 * "Moje wizyty" and leaves it.
 * Task Q8: a client signed in on the site ticks "Zapisz mnie automatycznie, gdy zwolni się termin";
 * the cabinet marks her "Auto" (screenshots q8-*).
 * Screenshots go to e2e/screenshots (80–80b, 80c–80d, 80g–80h).
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `waitlist-owner-${run}@example.com`;
const ANNA = `waitlist-anna-${run}@example.com`;
const BOB = `waitlist-bob-${run}@example.com`;
const CARA = `waitlist-cara-${run}@example.com`;
const DANA = `waitlist-dana-${run}@example.com`;
const PHONE = { width: 390, height: 844 };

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

test('a full day: the client joins the waiting list and leaves it from the email link', async ({
  browser,
  request,
}) => {
  // Task Q8 added a second client and a second cabinet visit: more time than the default.
  test.slow();
  const owner = await verifiedUser(request, OWNER, 'Aleksander Owner');
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', { headers: owner, data: { name: 'GESTALT' } }),
  );
  const location = await json<{ id: string; slug: string; version: number }>(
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
  await json(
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
  const staff = await json<{ id: string }>(
    await request.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Kasia', serviceIds: [service.id] },
    }),
  );
  // One visit fits a day: 10:00–10:45.
  await json(
    await request.put(`${base}/staff/${staff.id}/working-hours`, {
      headers: owner,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '10:00', end: '10:45' }],
        })),
      },
    }),
  );
  // The day after tomorrow is full.
  const free = await json<{ slots: { start: string; date: string }[] }>(
    await request.get(`/v1/public/locations/${location.slug}/availability`, {
      params: {
        serviceId: service.id,
        from: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
        to: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
      },
    }),
  );
  const taken = free.slots[0]!;
  await json(
    await request.post(`${base}/appointments`, {
      headers: owner,
      data: {
        serviceId: service.id,
        staffId: staff.id,
        start: taken.start,
        customer: { name: 'Jan Nowak', phone: '+48600000001' },
      },
    }),
  );

  // ── The client: the full day, "tell me when a time becomes free" ───────
  const context = await browser.newContext({ viewport: PHONE, locale: 'pl-PL' });
  const page = await context.newPage();
  await page.goto(`/pl/b/${location.slug}`);
  await page.getByRole('button', { name: /Strzyżenie męskie/ }).click();
  await page.getByRole('button', { name: /Kasia/ }).click();
  await expect(page.locator('.times button').first()).toBeVisible();
  const fullDay = page.locator('.day-strip button.full', {
    has: page.locator('b', { hasText: new RegExp(`^${Number(taken.date.slice(8))}$`) }),
  });
  await fullDay.first().click();
  await expect(page.getByText('Brak wolnych terminów tego dnia.')).toBeVisible();
  await page.getByRole('button', { name: 'Powiadom mnie, gdy zwolni się termin' }).click();
  const form = page.getByRole('form', { name: 'Powiadom mnie, gdy zwolni się termin' });
  // The pressed button is gone — the cursor waits in the first field.
  await expect(form.getByLabel('Imię i nazwisko')).toBeFocused();
  // Task 688 (errors at the field): sent empty — each field says what is missing under it.
  await form.getByRole('button', { name: 'Zapisz mnie na listę' }).click();
  await expect(form.locator('#waitlist-name-error')).toHaveText('Podaj imię.');
  await expect(form.locator('#waitlist-email-error')).toHaveText('Sprawdź adres e-mail.');
  await expect(form.locator('#waitlist-terms-error')).toHaveText(
    'Zaakceptuj regulamin, aby kontynuować.',
  );
  await expect(form.getByLabel('Imię i nazwisko')).toBeFocused();
  await expect(form.locator('.alert')).toHaveCount(0);
  await shot(page, '688-waitlist-field-errors');
  await form.getByLabel('Imię i nazwisko').fill('Anna Kowalska');
  await form.getByLabel('E-mail').fill(ANNA);
  await form.getByLabel(/^Akceptuję/).check();
  await shot(page, '80-client-waitlist-form');
  // Task 762 (owner's rule: errors where the action is): a refusal that is not about one field is
  // said right under "Zapisz mnie na listę", not above the form; what was typed stays.
  await page.route('**/waitlist', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        })
      : route.fallback(),
  );
  const join = form.getByRole('button', { name: 'Zapisz mnie na listę' });
  await join.click();
  await expect(form.locator('#waitlist-submit-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(join).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(form.locator('.alert')).toHaveCount(0);
  await expect(form.getByLabel('Imię i nazwisko')).toHaveValue('Anna Kowalska');
  await shot(page, '762-waitlist-join-error');
  await page.unrouteAll({ behavior: 'wait' });
  await join.click();
  await expect(page.getByText('Jesteś na liście oczekujących.')).toBeVisible();
  await shot(page, '80a-client-waitlist-joined');

  // ── Task 50c: the owner's "Lista oczekujących" ─────────────────────────
  await json(
    await request.post(`/v1/public/locations/${location.slug}/waitlist`, {
      data: {
        serviceId: service.id,
        date: taken.date,
        name: 'Bob Brown',
        email: BOB,
        phone: '+48600222333',
        acceptTerms: true,
      },
    }),
  );
  const desk = await browser.newContext({
    extraHTTPHeaders: freshAddress(),
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
  });
  const cabinet = await desk.newPage();
  await cabinet.goto('/pl/login');
  await cabinet.getByLabel('E-mail').fill(OWNER);
  await cabinet.getByLabel('Hasło').fill(PASSWORD);
  await cabinet.getByRole('button', { name: 'Zaloguj się' }).click();
  await cabinet.waitForURL(/\/pl\/app\/calendar/);
  // «Mój salon» → «Marketing» → tab (owner 28.11.2026).
  await cabinet.getByRole('link', { name: 'Marketing' }).first().click();
  await cabinet.locator('.section-tabs').getByRole('link', { name: 'Lista oczekujących' }).click();
  await expect(cabinet.getByRole('heading', { name: 'Lista oczekujących' })).toBeVisible();
  await expect(cabinet.getByText('Anna Kowalska')).toBeVisible();
  await expect(cabinet.getByText('Strzyżenie męskie · Kasia')).toBeVisible();
  await expect(cabinet.getByRole('link', { name: ANNA })).toBeVisible();
  await expect(cabinet.getByText('Strzyżenie męskie · dowolny specjalista')).toBeVisible();
  await expect(cabinet.getByRole('link', { name: '+48600222333' })).toBeVisible();
  await shot(cabinet, '80c-owner-waitlist');
  await cabinet.getByRole('button', { name: 'Usuń z listy: Bob Brown' }).click();
  await expect(cabinet.getByText('Usunąć Bob Brown z listy?', { exact: false })).toBeVisible();
  await shot(cabinet, '80d-owner-waitlist-remove');
  // Task 729 (owner's rule: errors where the action is): a refused removal is said under Bob's
  // row, not as a line at the top of the page; Bob stays on the list.
  await cabinet.route('**/waitlist/*/remove', (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } }),
  );
  await cabinet.getByRole('button', { name: 'Tak, usuń' }).click();
  const bobRow = cabinet.locator('li.list-row').filter({ hasText: 'Bob Brown' });
  await expect(bobRow.getByRole('alert')).toHaveText('Zbyt wiele prób. Odczekaj chwilę.');
  await expect(
    cabinet.getByRole('button', { name: 'Usuń z listy: Bob Brown' }),
  ).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(cabinet.locator('.alert')).toHaveCount(0);
  await shot(cabinet, '729-waitlist-remove-error');
  await cabinet.unrouteAll({ behavior: 'wait' });
  await cabinet.getByRole('button', { name: 'Usuń z listy: Bob Brown' }).click();
  await expect(bobRow.getByRole('alert')).toHaveCount(0);
  await cabinet.getByRole('button', { name: 'Tak, usuń' }).click();
  await expect(cabinet.getByText('Usunięto Bob Brown z listy oczekujących.')).toBeVisible();
  await expect(cabinet.getByText('Bob Brown', { exact: true })).toHaveCount(0);
  await expect(cabinet.getByText('Anna Kowalska')).toBeVisible();
  // The cabinet stays open: the Q8 part below looks at the list again.

  // ── The email's link: what she waits for, and leaving the list ─────────
  const mail = await waitForEmail(ANNA, /Jesteś na liście oczekujących/);
  expect(mail.text).toContain('Strzyżenie męskie u Kasia (Gestalt Barbershop)');
  const link = /https?:\/\/\S+\/pl\/w\/[\w-]+/.exec(mail.text)?.[0];
  expect(link, 'leave link').toBeTruthy();
  await page.goto(new URL(link!).pathname);
  await expect(page.getByRole('heading', { name: 'Gestalt Barbershop' })).toBeVisible();
  await expect(page.getByText('Czekasz na wolny termin.')).toBeVisible();
  await shot(page, '80b-client-waitlist-link');
  // Task 757 (owner's rule: errors where the action is): a refused "Wypisz mnie z listy" is said
  // right under the button, not at the top of the page.
  await page.route('**/v1/public/waitlist/*/cancel', (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } }),
  );
  const leave = page.getByRole('button', { name: 'Wypisz mnie z listy' });
  await leave.click();
  await expect(page.locator('#waitlist-leave-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(leave).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(page.locator('.alert')).toHaveCount(0);
  await expect(page.getByText('Czekasz na wolny termin.')).toBeVisible();
  await shot(page, '757-waitlist-leave-error');
  await page.unrouteAll({ behavior: 'wait' });
  await leave.click();
  await expect(page.getByText('Nie ma Cię już na liście oczekujących.')).toBeVisible();
  await context.close();

  // ── Signed in on the site: her own list with "od – do" (owner 08.12.2026) ─
  const site = await browser.newContext({ viewport: PHONE, isMobile: true, locale: 'pl-PL' });
  const dana = await site.newPage();
  await dana.goto('/pl/c');
  await dana.getByLabel('E-mail').fill(DANA);
  await dana.getByRole('button', { name: 'Wyślij kod' }).click();
  const danaCode = await waitForEmail(DANA, /Kod logowania do Twoich wizyt/);
  await dana.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(danaCode.text)![1]!);
  await dana.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(dana.getByText(`Zalogowano jako ${DANA}`, { exact: true })).toBeVisible();
  await dana.goto(`/pl/b/${location.slug}`);
  await dana.getByRole('button', { name: /Strzyżenie męskie/ }).click();
  await dana.getByRole('button', { name: /Kasia/ }).click();
  await expect(dana.locator('.times button').first()).toBeVisible();
  await dana
    .locator('.day-strip button.full', {
      has: dana.locator('b', { hasText: new RegExp(`^${Number(taken.date.slice(8))}$`) }),
    })
    .first()
    .click();
  await dana.getByRole('button', { name: 'Powiadom mnie, gdy zwolni się termin' }).click();
  const danaForm = dana.getByRole('form', { name: 'Powiadom mnie, gdy zwolni się termin' });
  // Her own email: no field to fill in.
  await expect(danaForm.getByText(DANA)).toBeVisible();
  await expect(danaForm.getByRole('textbox', { name: 'E-mail', exact: true })).toHaveCount(0);
  // Owner 08.12.2026: no "book me automatically" any more — a freed time is held to confirm.
  await expect(danaForm.getByText(/automatycznie/)).toHaveCount(0);
  await danaForm.getByLabel('Imię i nazwisko').fill('Dana Lis');
  // "Tylko w wybranych godzinach": od – do (the whole day until ticked).
  await expect(danaForm.locator('#waitlist-from')).toHaveCount(0);
  await danaForm.getByLabel('Tylko w wybranych godzinach').check();
  const from = danaForm.locator('#waitlist-from');
  const to = danaForm.locator('#waitlist-to');
  await expect(from).toHaveValue('12:00');
  await expect(to).toHaveValue('19:00');
  // Same "od" and "do" (shorter than 30 minutes).
  await from.selectOption('18:30');
  await to.selectOption('18:30');
  await danaForm.getByLabel(/^Akceptuję/).check();
  await danaForm.getByRole('button', { name: 'Zapisz mnie na listę' }).click();
  // Too short a window: said at the "Do" picker (errors at the field).
  await expect(to).toHaveAttribute('aria-invalid', 'true');
  await expect(
    danaForm.getByText('„Do” musi być co najmniej 30 minut po „Od”.', { exact: true }),
  ).toBeVisible();
  await shot(dana, '0812-site-waitlist-window-error');
  await from.selectOption('09:00');
  await expect(to).not.toHaveAttribute('aria-invalid', 'true');
  await to.selectOption('13:00');
  await shot(dana, '0812-site-waitlist-window');
  await danaForm.getByRole('button', { name: 'Zapisz mnie na listę' }).click();
  await expect(
    dana.getByText('Jesteś na liście. Gdy zwolni się termin, przytrzymamy go dla Ciebie 30 minut'),
  ).toBeVisible();
  await shot(dana, '0812-site-waitlist-joined');
  // "Moje wizyty": the waiting list with her hours, above the visits.
  await dana.goto('/pl/c');
  const mine = dana.getByRole('region', { name: 'Lista oczekujących' });
  await expect(mine.getByText(/09:00–13:00/)).toBeVisible();
  await expect(mine.getByText('Czekasz na wolny termin', { exact: true })).toBeVisible();
  await shot(dana, '0812-site-visits-waitlist');
  await site.close();
  // The salon sees her hours; nobody is booked automatically.
  const listed = await json<{
    items: {
      email: string;
      autoBook: boolean;
      windowFrom: string | null;
      windowTo: string | null;
    }[];
  }>(await request.get(`${base}/waitlist`, { headers: owner }));
  expect(listed.items.find((e) => e.email === DANA)).toMatchObject({
    autoBook: false,
    windowFrom: '09:00',
    windowTo: '13:00',
  });
  await cabinet.reload();
  await expect(cabinet.getByText('Dana Lis')).toBeVisible();
  await expect(cabinet.getByText(/09:00–13:00/)).toHaveCount(1);
  await expect(cabinet.getByText(/Auto — zapiszemy od razu/)).toHaveCount(0);
  await shot(cabinet, '0812-owner-waitlist-window');
  await desk.close();

  // ── Task 51: the client app (web preview of apps/mobile-client) ────────
  // Cara signs in with an emailed code and has the salon in her favourites.
  await json(await request.post('/v1/client/auth/code', { data: { email: CARA, locale: 'pl' } }));
  const codeMail = await waitForEmail(CARA, /Kod logowania do Twoich wizyt/);
  const session = await json<{ token: string }>(
    await request.post('/v1/client/auth/verify', {
      data: { email: CARA, code: /\b(\d{6})\b/.exec(codeMail.text)![1], clientType: 'mobile' },
    }),
  );
  await json(
    await request.put(`/v1/client/favorites/${location.slug}`, {
      headers: { Authorization: `Bearer ${session.token}` },
    }),
  );
  const clientApp = await serveApp('mobile-client');
  try {
    const appContext = await browser.newContext({
      viewport: PHONE,
      locale: 'pl-PL',
      isMobile: true,
    });
    await appContext.addInitScript((token) => {
      localStorage.setItem('beauty.client.session', token);
    }, session.token);
    const phone = await appContext.newPage();
    await phone.goto(clientApp.url);
    await openClientTab(phone, 'visits');
    await expect(phone.getByRole('tab', { name: 'Nadchodzące', selected: true })).toBeVisible();
    await expect(phone.getByText(`Zalogowano jako ${CARA}`)).toHaveCount(0);
    await phone.getByRole('tab', { name: 'Profil', exact: true }).click();
    await phone.getByRole('tab', { name: 'Ulubione' }).click();
    await phone.getByRole('button', { name: 'Umów wizytę' }).click();
    // Kasia is the only specialist: straight to her free times.
    await phone.getByRole('button', { name: /^Strzyżenie męskie,/ }).click();
    await expect(phone.getByRole('heading', { name: 'Wybierz termin' })).toBeVisible();
    await expect(phone.getByRole('button', { name: /^\d{2}:\d{2}$/ }).first()).toBeVisible();
    await phone
      .getByRole('button', { name: 'Nie ma dogodnego dnia? Powiadom mnie, gdy zwolni się termin' })
      .click();
    await expect(phone.getByRole('heading', { name: 'Lista oczekujących' })).toBeVisible();
    // Only days without free times are offered; the full day is one of them.
    const appFullDay = phone
      .getByRole('button', { name: /^Czekam na termin:/ })
      .filter({ hasText: new RegExp(`\\D${Number(taken.date.slice(8))}$`) });
    // A name is needed first.
    await appFullDay.first().click();
    await expect(phone.getByText('Wpisz imię i nazwisko.')).toBeVisible();
    await phone
      .getByRole('textbox', { name: 'Imię i nazwisko' })
      .filter({ visible: true })
      .fill('Cara Nowak');
    const hours = windowControls(phone);
    await hours.toggle.check();
    await hours.pick('to', '12:00');
    await appFullDay.first().click();
    await expect(hours.to).toHaveAttribute('aria-invalid', 'true');
    await expect(hours.to).toHaveAccessibleDescription(hours.error);
    await hours.pick('to', '19:00');
    await appFullDay.first().click();
    await expect(
      phone.getByText('Zapisano na listę oczekujących:', { exact: false }),
    ).toBeVisible();
    await expect(phone.getByText(/Dostaniesz e-mail, gdy zwolni się termin/)).toBeVisible();
    await expect(appFullDay.first()).toHaveAttribute('aria-pressed', 'true');
    await shot(phone, '80g-client-app-waitlist-join');
    const joinedMail = await waitForEmail(CARA, /Jesteś na liście oczekujących/);
    expect(joinedMail.text).toContain('Strzyżenie męskie u Kasia (Gestalt Barbershop)');

    // "Moje wizyty": the waiting list above the visits; leaving takes it away.
    await phone.reload();
    await openClientTab(phone, 'visits');
    await expect(phone.getByRole('tab', { name: 'Nadchodzące', selected: true })).toBeVisible();
    await expect(phone.getByText(`Zalogowano jako ${CARA}`)).toHaveCount(0);
    await expect(phone.getByRole('heading', { name: 'Lista oczekujących' })).toBeVisible();
    await expect(phone.getByText('Czekamy na wolny termin')).toBeVisible();
    // Owner 08.12.2026: the server books nobody automatically (the app's switch goes — Codex).
    await expect(phone.getByText('Zapiszemy Cię automatycznie')).toHaveCount(0);
    await expect(phone.getByText('Gestalt Barbershop').first()).toBeVisible();
    await shot(phone, '80h-client-app-waitlist-list');
    await phone.getByRole('button', { name: /^Wypisz się: Strzyżenie męskie/ }).click();
    await phone.getByRole('button', { name: 'Tak, wypisz', exact: true }).click();
    await expect(phone.getByRole('heading', { name: 'Lista oczekujących' })).toHaveCount(0);
    await phone.reload();
    await openClientTab(phone, 'visits');
    await expect(phone.getByRole('tab', { name: 'Nadchodzące', selected: true })).toBeVisible();
    await expect(phone.getByText(`Zalogowano jako ${CARA}`)).toHaveCount(0);
    await expect(phone.getByText('Czekamy na wolny termin')).toHaveCount(0);
    const businessApp = await serveApp('mobile-business');
    try {
      const bookingDesk = await browser.newContext({
        viewport: PHONE,
        locale: 'pl-PL',
        isMobile: true,
        extraHTTPHeaders: freshAddress(),
      });
      try {
        const app = await bookingDesk.newPage();
        await app.goto(businessApp.url);
        await app.getByLabel('E-mail lub telefon').fill(OWNER);
        await app.getByRole('button', { name: 'Wyślij kod' }).click();
        const signIn = await waitForEmail(OWNER, /Kod logowania do aplikacji salonu/);
        await app.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(signIn.text)![1]!);
        await app.getByRole('button', { name: 'Zaloguj się' }).click();
        await expect(app.getByRole('button', { name: 'Dziś', exact: true })).toBeVisible();
        const now = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Europe/Warsaw',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(new Date());
        const daysAhead = (Date.parse(taken.date) - Date.parse(now)) / 86400000;
        for (let i = 0; i < daysAhead; i++) {
          await stepCalendarDay(app, 1);
        }
        await app.getByTestId('calendar-summary-action').click();
        await app.getByRole('button', { name: new RegExp('na liście oczekujących' + '$') }).click();
        await expect(app.getByText('Dana Lis', { exact: true })).toBeVisible();
        // Owner 08.12.2026: nobody is booked automatically any more.
        await expect(app.getByText('Zapis automatyczny', { exact: true })).toHaveCount(0);
      } finally {
        await bookingDesk.close();
      }
    } finally {
      businessApp.server.close();
    }
    await appContext.close();
  } finally {
    clientApp.server.close();
  }
});
