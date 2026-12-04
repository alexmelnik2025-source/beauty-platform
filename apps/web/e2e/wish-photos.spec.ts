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
 * Task 80b/80f: "Pokaż, co chcesz". The owner lets clients add example photos for a service;
 * a client books with a photo (through the API, as the booking page and the app do); the
 * owner sees the photo in the visit card and in the business app; on the booking page the
 * client adds and removes a photo on the code step and by the visit link; in the client app
 * the client adds a photo from the gallery while booking and removes it in "Moje wizyty" (task 80j).
 * Screenshots 21p–21r, 05p, 07p, 05q, 07q.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `photos-owner-${run}@example.com`;
const CLIENT = `photos-client-${run}@example.com`;
const CLIENT2 = `photos-client2-${run}@example.com`;
const CLIENT3 = `photos-client3-${run}@example.com`;
/** Unique, so the app's catalogue search finds this salon only. */
const SALON = `Gestalt Foto ${run}`;
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
/** The salon's own address: the API limits sign-ups, sign-ins and codes per address. */
const OWNER_IP = freshAddress();
/** A client of its own (the API limits holds and codes per address). */
const CLIENT_IP = freshAddress();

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

/** A small photo drawn in the browser (like the one a phone would send after shrinking). */
async function drawnPhoto(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 400;
    const ctx = canvas.getContext('2d')!;
    const gradient = ctx.createLinearGradient(0, 0, 320, 400);
    gradient.addColorStop(0, '#c8a46a');
    gradient.addColorStop(1, '#1d1d1b');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 320, 400);
    ctx.fillStyle = '#ffffff';
    ctx.font = '40px sans-serif';
    ctx.fillText('FADE', 100, 210);
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1]!;
  });
  return Buffer.from(base64, 'base64');
}

test('the owner asks for photos; the client adds one; the specialist sees it', async ({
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
        bookingTerms: '# Regulamin rezerwacji\n\nRezerwacja jest bezpłatna.',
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
          intervals: [{ start: '09:00', end: '18:00' }],
        })),
      },
    }),
  );

  // ── The owner switches photos on in the service window ─────────────────
  const desk = await browser.newContext({
    viewport: DESKTOP,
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
  await cabinet.goto('/pl/app/services');
  await cabinet.getByRole('button', { name: /Strzyżenie fade/ }).click();
  const dialog = cabinet.getByRole('dialog');
  const ask = dialog.getByRole('checkbox', { name: /Klient może dodać zdjęcia-inspiracje/ });
  await expect(ask).not.toBeChecked();
  await ask.check();
  await shot(cabinet, '21p-owner-service-wish-photos');
  await dialog.getByRole('button', { name: 'Zapisz' }).click();
  await expect(dialog).toBeHidden();
  const page = await json<{ services: { id: string; wishPhotos: boolean }[] }>(
    await request.get(`/v1/public/locations/${location.slug}`),
  );
  expect(page.services.find((s) => s.id === service.id)?.wishPhotos).toBe(true);

  // ── A client books with an example photo ───────────────────────────────
  const free = await json<{ slots: { start: string; date: string }[] }>(
    await request.get(`/v1/public/locations/${location.slug}/availability`, {
      params: {
        serviceId: service.id,
        staffId: staff.id,
        from: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
        to: new Date(Date.now() + 4 * 86_400_000).toISOString().slice(0, 10),
      },
    }),
  );
  const slot = free.slots[0]!;
  const hold = await json<{ holdId: string; holdToken: string }>(
    await request.post(`/v1/public/locations/${location.slug}/holds`, {
      headers: CLIENT_IP,
      data: { serviceId: service.id, staffId: staff.id, start: slot.start },
    }),
  );
  await json(
    await request.post(`/v1/public/holds/${hold.holdId}/photos`, {
      headers: { ...CLIENT_IP, 'X-Hold-Token': hold.holdToken, 'Content-Type': 'image/jpeg' },
      data: await drawnPhoto(cabinet),
    }),
  );
  await json(
    await request.post(`/v1/public/holds/${hold.holdId}/code`, {
      headers: CLIENT_IP,
      data: {
        holdToken: hold.holdToken,
        name: 'Piotr Zieliński',
        phone: '+48600300400',
        email: CLIENT,
        locale: 'pl',
        acceptTerms: true,
      },
    }),
  );
  const mail = await waitForEmail(CLIENT, /Kod potwierdzenia/);
  const booked = await json<{ appointment: { id: string } }>(
    await request.post(`/v1/public/holds/${hold.holdId}/confirm`, {
      headers: CLIENT_IP,
      data: { holdToken: hold.holdToken, code: /\b(\d{6})\b/.exec(mail.text)![1] },
    }),
  );

  // ── The visit card: the photo from the client ──────────────────────────
  await cabinet.goto(`/pl/app/calendar?date=${slot.date}`);
  await cabinet.getByRole('button', { name: /Piotr Zieliński/ }).click();
  const photos = cabinet.getByRole('region', { name: 'Zdjęcia od klienta' });
  await expect(photos).toBeVisible();
  const img = photos.getByRole('img', { name: 'Zdjęcie od klienta 1' });
  await expect(img).toBeVisible();
  expect(
    await img.evaluate(async (el) => {
      const image = el as HTMLImageElement;
      await image.decode();
      return image.naturalWidth;
    }),
  ).toBe(320);
  await expect(photos).toContainText('Zdjęcia zostaną usunięte');
  await shot(cabinet, '21q-owner-visit-wish-photos');
  const list = await json<{ items: unknown[] }>(
    await request.get(`${base}/appointments/${booked.appointment.id}/photos`, { headers: owner }),
  );
  expect(list.items).toHaveLength(1);
  await desk.close();

  // ── The business app (web preview of apps/mobile-business): the same photo ──
  const businessApp = await serveApp('mobile-business');
  try {
    const phone = await (
      await browser.newContext({
        viewport: PHONE,
        locale: 'pl-PL',
        isMobile: true,
        extraHTTPHeaders: OWNER_IP,
      })
    ).newPage();
    await phone.goto(businessApp.url);
    await phone.getByLabel('E-mail lub telefon').fill(OWNER);
    await phone.getByRole('button', { name: 'Wyślij kod' }).click();
    const code = await waitForEmail(OWNER, /Kod logowania do aplikacji salonu/);
    await phone.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(code.text)![1]!);
    await phone.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(phone.getByRole('button', { name: 'Dziś' })).toBeVisible();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(
      new Date(),
    );
    const daysAhead = Math.round((Date.parse(slot.date) - Date.parse(today)) / 86_400_000);
    for (let i = 0; i < daysAhead; i++) {
      await phone.getByRole('button', { name: 'Następny dzień' }).click();
    }
    await phone.getByText('Piotr Zieliński').first().click();
    await expect(phone.getByText('📷 Zdjęcia od klienta')).toBeVisible();
    const appPhoto = phone.getByRole('link', { name: 'Zdjęcie od klienta 1' });
    await expect(appPhoto).toBeVisible();
    await shot(phone, '21r-business-app-visit-photos');
  } finally {
    businessApp.server.close();
  }

  // ── The booking page: "Pokaż, co chcesz" on the code step ──────────────
  const phoneContext = await browser.newContext({
    viewport: PHONE,
    locale: 'pl-PL',
    extraHTTPHeaders: freshAddress(),
  });
  const client = await phoneContext.newPage();
  await client.goto(`/pl/b/${location.slug}`);
  await client.getByRole('button', { name: /Strzyżenie fade/ }).click();
  await client.getByRole('button', { name: /Kasia/ }).click();
  await client.locator('.times button').first().click();
  await client.getByLabel('Imię i nazwisko').fill('Ola Nowak');
  await client.getByLabel('Telefon').fill('600 500 400');
  await client.getByLabel('E-mail').fill(CLIENT2);
  await client.getByLabel(/Akceptuję regulamin rezerwacji/).check();
  await client.getByRole('button', { name: 'Wyślij kod' }).click();
  // Task Q5: the wishes are folded under "Potwierdź wizytę".
  await client.getByText('+ Dodaj życzenie').click();
  await expect(client.getByRole('heading', { name: '📷 Pokaż, co chcesz' })).toBeVisible();
  await client.locator('input[type=file]').setInputFiles({
    name: 'fade.jpg',
    mimeType: 'image/jpeg',
    buffer: await drawnPhoto(client),
  });
  const mine = client.getByRole('img', { name: 'Twoje zdjęcie 1' });
  await expect(mine).toBeVisible();
  await shot(client, '05p-booking-wish-photos');
  // Task 782 (owner's rule: errors where the action is): a refused "Usuń" is said under that
  // photo, with its "!", not as a box under the whole step; the photo stays.
  await client.route('**/holds/*/photos/*', (route) =>
    route.request().method() === 'DELETE'
      ? route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        })
      : route.fallback(),
  );
  const removeHeld = client.getByRole('button', { name: 'Usuń: Twoje zdjęcie 1' });
  await removeHeld.click();
  const heldItem = client.locator('.wish-photos__item').filter({ has: removeHeld });
  await expect(heldItem.locator('.field-error')).toHaveText('Zbyt wiele prób. Odczekaj chwilę.');
  await expect(removeHeld).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(client.locator('.wishes-step .alert')).toHaveCount(0);
  await expect(mine).toBeVisible();
  await shot(client, '782-booking-photo-remove-error');
  await client.unroute('**/holds/*/photos/*');
  await client.getByRole('button', { name: 'Usuń: Twoje zdjęcie 1' }).click();
  await expect(mine).toHaveCount(0);
  await expect(client.getByText('＋ Dodaj zdjęcie')).toBeVisible();

  // ── Piotr's visit link: his photo, removable before the visit ─────────
  const confirmation = await waitForEmail(CLIENT, /Wizyta potwierdzona/);
  const manage = /(\/pl\/m\/\S+)/.exec(confirmation.text)![1]!;
  await client.goto(manage);
  await expect(client.getByRole('heading', { name: '📷 Pokaż, co chcesz' })).toBeVisible();
  await expect(client.getByRole('img', { name: 'Twoje zdjęcie 1' })).toBeVisible();
  await expect(client.getByText(/Zdjęcia usuniemy/)).toBeVisible();
  await shot(client, '07p-visit-wish-photos');
  // Task 776 (owner's rule: errors where the action is): a refused "Usuń" is said under that
  // photo, not above all of them; the photo stays.
  await client.route('**/photos/*', (route) =>
    route.request().method() === 'DELETE'
      ? route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        })
      : route.fallback(),
  );
  const removeMine = client.getByRole('button', { name: 'Usuń: Twoje zdjęcie 1' });
  await removeMine.click();
  const photoItem = client.locator('.wish-photos__item').filter({ has: removeMine });
  await expect(photoItem.locator('.field-error')).toHaveText('Zbyt wiele prób. Odczekaj chwilę.');
  await expect(removeMine).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(
    client.getByRole('region', { name: '📷 Pokaż, co chcesz' }).locator('.alert'),
  ).toHaveCount(0);
  await expect(client.getByRole('img', { name: 'Twoje zdjęcie 1' })).toBeVisible();
  await shot(client, '776-visit-photo-remove-error');
  await client.unroute('**/photos/*');
  await removeMine.click();
  await expect(client.getByRole('heading', { name: '📷 Pokaż, co chcesz' })).toHaveCount(0);
  const photo = await drawnPhoto(client);
  await phoneContext.close();

  // ── The client app (web preview of apps/mobile-client): a photo from the gallery ──
  const clientApp = await serveApp('mobile-client');
  const appContext = await browser.newContext({
    viewport: PHONE,
    isMobile: true,
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
    extraHTTPHeaders: freshAddress(),
  });
  try {
    const app = await appContext.newPage();
    await app.goto(clientApp.url);
    await app.getByRole('button', { name: 'Znajdź salon' }).click();
    await app.getByLabel('Czego szukasz? Usługa, salon, miasto lub ulica').fill(SALON);
    await app
      .getByRole('article', { name: SALON })
      .getByRole('button', { name: 'Zobacz salon' })
      .click();
    await app.getByRole('button', { name: 'Umów wizytę' }).click();
    await expect(app.getByRole('heading', { name: 'Wybierz usługę' })).toBeVisible();
    await app
      .getByRole('button', { name: /^Umów: / })
      .first()
      .click();
    const time = app.getByRole('button', { name: /^\d{2}:\d{2}$/ }).first();
    await expect(time).toBeVisible();
    await time.click();
    await expect(app.getByRole('heading', { name: 'Twoje dane' })).toBeVisible();
    await app.getByRole('textbox', { name: 'Imię i nazwisko' }).fill('Ewa Kowalska');
    await app.getByRole('textbox', { name: 'Telefon' }).fill('600 300 200');
    await app.getByRole('textbox', { name: 'E-mail', exact: true }).fill(CLIENT3);
    await app.getByRole('checkbox', { name: /Akceptuję regulamin rezerwacji/ }).click();
    await app.getByRole('button', { name: 'Wyślij kod' }).click();
    await app.getByRole('button', { name: '+ Dodaj życzenie' }).click();
    await expect(app.getByRole('heading', { name: '📷 Pokaż, co chcesz' })).toBeVisible();
    // The gallery on a phone; in the web preview the picker opens the browser's file chooser
    // (waited for first, so the browser does not cancel it at once).
    const chooser = app.waitForEvent('filechooser', { timeout: 15_000 });
    await app.getByRole('button', { name: '＋ Dodaj zdjęcie' }).click();
    await (await chooser).setFiles({ name: 'fade.jpg', mimeType: 'image/jpeg', buffer: photo });
    // react-native-web draws a picture as a labelled box with an <img> inside: either will do.
    const inApp = app.getByRole('img', { name: 'Twoje zdjęcie 1' }).first();
    await expect(inApp).toBeVisible();
    await shot(app, '05q-client-app-wish-photos');
    // The photo goes with the visit once the code books it.
    const codeMail = await waitForEmail(CLIENT3, /Kod potwierdzenia/);
    await app
      .getByRole('textbox', { name: 'Kod z e-maila' })
      .fill(/\b(\d{6})\b/.exec(codeMail.text)![1]!);
    await app.getByRole('button', { name: 'Potwierdź wizytę' }).click();
    await expect(app.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
    const ewaMail = await waitForEmail(CLIENT3, /Wizyta potwierdzona/);
    const ewaToken = /\/pl\/m\/(\S+)/.exec(ewaMail.text)![1]!;
    const ewaPhotos = await json<{ items: unknown[] }>(
      await request.get(`/v1/public/appointments/${ewaToken}/photos`),
    );
    expect(ewaPhotos.items).toHaveLength(1);

    // Task 80j: signed in, the visit card in "Moje wizyty" shows the photo; removable before the visit.
    // The remounted sign-in screen can insert "Open now" above the next button.
    const directory = app.waitForResponse('**/v1/public/locations?page=1&pageSize=1');
    await app.getByRole('button', { name: 'Zaloguj się do „Moich wizyt”' }).click();
    const { openNowCount } = await (await directory).json();
    if (openNowCount > 0) {
      await expect(
        app.getByRole('button', { name: `Otwarte teraz (${openNowCount})`, exact: true }),
      ).toBeVisible();
    }
    await expect(app.getByLabel('E-mail', { exact: true })).toHaveValue(CLIENT3);
    await app.getByRole('button', { name: 'Wyślij kod' }).click();
    const signInCode = app.getByLabel('Kod z e-maila', { exact: true });
    await expect(signInCode).toBeEditable();
    const signInMail = await waitForEmail(CLIENT3, /Kod logowania do Twoich wizyt/);
    await signInCode.fill(/\b(\d{6})\b/.exec(signInMail.text)![1]!);
    await app.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(app.getByText(`Zalogowano jako ${CLIENT3}`)).toBeVisible();
    await app
      .getByRole('button', { name: new RegExp(`Strzyżenie fade, ${SALON}`) })
      .first()
      .click();
    await expect(app.getByRole('heading', { name: '📷 Pokaż, co chcesz' })).toBeVisible();
    await expect(app.getByRole('img', { name: 'Twoje zdjęcie 1' }).first()).toBeVisible();
    await expect(app.getByText(/Zdjęcia usuniemy \d+ \S+ \d{4}\./)).toBeVisible();
    await shot(app, '07q-client-app-visit-photos');
    await app.getByRole('button', { name: 'Usuń: Twoje zdjęcie 1' }).click();
    await expect(app.getByRole('img', { name: 'Twoje zdjęcie 1' })).toHaveCount(0);
    const afterRemove = await json<{ items: unknown[] }>(
      await request.get(`/v1/public/appointments/${ewaToken}/photos`),
    );
    expect(afterRemove.items).toHaveLength(0);
  } finally {
    await appContext.close();
    clientApp.server.close();
  }
});
