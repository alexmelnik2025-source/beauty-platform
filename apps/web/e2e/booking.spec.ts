import { enableTestMarket, clearTestMarkets, placeSalon } from './location-countries';
import { openClientTab, openVisitsSignIn } from './client-tabs';
import { stepCalendarDay } from './calendar-day-navigation';
import { signInForBooking } from './booking-account';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Locator,
  type Page,
  type Route,
} from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { freshAddress } from './addresses';
import { openSettingsCard } from './settings';
import { clearMailbox, listTo, waitForEmail } from './mailpit';
import { openBusinessMenu, serveApp } from './mobile-app';
import { waitForSmsCode } from './sms-log';
import { settleName } from './visit-checkout';
import { searchFor } from './salon-search';
import { openMonth } from './calendar-panel';

/**
 * The main scenario end to end, through the real web app, API, database and email:
 * a client books on a phone and confirms with the emailed code → the appointment is
 * in the salon's calendar and in the staff member's own calendar → the emails went out.
 * Screenshots of every step go to e2e/screenshots (CI uploads them).
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `owner-${run}@example.com`;
const KASIA = `kasia-${run}@example.com`;
const CLIENT = `anna-${run}@example.com`;
const CLIENT2 = `ola-${run}@example.com`;
const CLIENT3 = `piotr-${run}@example.com`;
/** Books in the client app without signing in first. */
const CLIENT4 = `marek-${run}@example.com`;
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/screenshots/${name}.png` });

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

/** Registers, confirms the email from Mailpit and signs in (mobile client: token in body). */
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

async function signIn(page: Page, email: string) {
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/pl\/app\/calendar/);
}

/**
 * A picture like one from a phone camera, drawn in the browser: `width`×`height`
 * pixels, as PNG or JPEG, for the file pickers of the cabinet.
 */
async function testPhoto(page: Page, name: string, width: number, height: number) {
  const type = name.endsWith('.png') ? 'image/png' : 'image/jpeg';
  const base64 = await page.evaluate(
    ({ width, height, type }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d')!;
      const gradient = ctx.createLinearGradient(0, 0, width, height);
      gradient.addColorStop(0, '#1d1d1b');
      gradient.addColorStop(1, '#c8a46a');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#ffffff';
      ctx.font = `${Math.round(height / 6)}px sans-serif`;
      ctx.fillText('GESTALT', width / 10, height / 2);
      return canvas.toDataURL(type, 0.95).split(',')[1]!;
    },
    { width, height, type },
  );
  return { name, mimeType: type, buffer: Buffer.from(base64, 'base64') };
}

/** Pixel size of a shown picture once it has loaded. */
const naturalSize = (img: Locator) =>
  img.evaluate(async (el) => {
    const image = el as HTMLImageElement;
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  });

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

test.afterEach(clearTestMarkets);

test('a client books online; the visit is in the salon and staff calendars; emails go out', async ({
  browser,
  request,
}) => {
  await clearMailbox();

  // ── The salon, set up through the API ──────────────────────────────────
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
        // Online booking can be switched on only with the salon's own legal texts.
        bookingTerms:
          '# Regulamin rezerwacji\n\nRezerwacja jest bezpłatna. Zmiany do 2 godzin przed wizytą.',
        privacyPolicy: '# Polityka prywatności\n\nAdministratorem danych jest GESTALT.',
        // Longer than the 2-hour change deadline: the first free time can always be changed
        // online, whatever time of day the test runs.
        minLeadMinutes: 180,
        languages: ['pl', 'uk', 'ru'],
        description: 'Barbershop na Woli.\nKawa i parking dla klientów.',
        // Where the salon is on the catalogue map.
        latitude: 52.2325,
        longitude: 20.9563,
      },
    }),
  );
  const category = await json<{ id: string }>(
    await request.post(`${base}/service-categories`, { headers: owner, data: { name: 'Włosy' } }),
  );
  const services: { id: string }[] = [];
  for (const [name, durationMinutes, priceGrosze, color] of [
    ['Strzyżenie męskie', 45, 9000, '#1F3A93'],
    ['Strzyżenie + broda', 75, 14000, '#7A2E8E'],
    ['Broda', 30, 6000, '#2E7D32'],
  ] as const) {
    services.push(
      await json(
        await request.post(`${base}/services`, {
          headers: owner,
          data: {
            name,
            durationMinutes,
            priceGrosze,
            bufferMinutes: 0,
            categoryId: category.id,
            color,
          },
        }),
      ),
    );
  }
  const staffIds: string[] = [];
  for (const [displayName, languages, specialties] of [
    ['Kasia', ['pl', 'uk'], ['barber', 'hairdresser']],
    ['Ola', ['pl'], ['barber']],
    ['Alex', ['pl', 'en'], []],
  ] as const) {
    const staff = await json<{ id: string }>(
      await request.post(`${base}/staff`, {
        headers: owner,
        data: { displayName, languages, specialties, serviceIds: services.map((s) => s.id) },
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
    staffIds.push(staff.id);
  }

  // Kasia gets her own account by invitation.
  await json(
    await request.post(`/v1/organizations/${org.id}/invitations`, {
      headers: owner,
      data: { email: KASIA, role: 'staff', locationIds: [location.id], staffMemberId: staffIds[0] },
    }),
  );
  const invitation = await waitForEmail(KASIA, /Zaproszenie/);
  const inviteToken = /\/invite\/(\S+)/.exec(invitation.text)![1]!;
  const kasia = await verifiedUser(request, KASIA, 'Kasia Nowak');
  await json(await request.post(`/v1/invitations/${inviteToken}/accept`, { headers: kasia }));

  const desk = await browser.newContext({ viewport: DESKTOP, locale: 'pl-PL' });
  const ownerPage = await desk.newPage();
  await signIn(ownerPage, OWNER);
  await ownerPage.setViewportSize({ width: 320, height: 844 });
  await ownerPage.goto('/pl/app/online-booking?s=wishes');
  const menuEditor = ownerPage.getByRole('region', { name: 'Pytania przy rezerwacji' });
  await menuEditor.getByLabel(/Coś do picia/).check();
  await menuEditor.getByRole('button', { name: 'Dodaj', exact: true }).click();
  await menuEditor.getByRole('textbox', { name: 'Nazwa', exact: true }).fill('Cola');
  await menuEditor
    .getByLabel('Dodaj zdjęcie', { exact: true })
    .setInputFiles(await testPhoto(ownerPage, 'cola.jpg', 480, 320));
  await ownerPage.getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(ownerPage.getByText('Zapisano', { exact: true })).toBeVisible();
  expect(await naturalSize(menuEditor.locator('img'))).toEqual([256, 256]);
  await ownerPage.setViewportSize(DESKTOP);

  // ── The catalogue: found by spoken language, opened from the list ──────
  const finder = await browser.newContext({ viewport: PHONE, locale: 'pl-PL', isMobile: true });
  const visitor = await finder.newPage();
  await visitor.goto('/pl');
  // The big "Znajdź salon" of the home page (the same link is in the menu above it, task 180).
  await visitor
    .getByRole('main')
    .getByRole('link', { name: /Znajdź salon/ })
    .click();
  await expect(visitor.getByRole('heading', { name: 'Znajdź salon' })).toBeVisible();
  // Task Q5 / 649: the title and the site's language on one line on a 390 px phone.
  const titleBox = (await visitor.getByRole('heading', { name: 'Znajdź salon' }).boundingBox())!;
  const langBox = (await visitor.locator('.directory-top .lang-menu summary').boundingBox())!;
  expect(langBox.y).toBeLessThan(titleBox.y + titleBox.height);
  expect(langBox.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width);
  expect(langBox.x + langBox.width).toBeLessThanOrEqual(PHONE.width);
  await visitor
    .getByRole('searchbox', { name: 'Szukaj: nazwa, miasto, ulica lub usługa' })
    .fill('Gestalt Barbershop');
  const card = visitor.getByRole('article', { name: 'Gestalt Barbershop' });
  await expect(card).toBeVisible();
  await expect(visitor.getByText('Znalezione salony: 1')).toBeVisible();
  await expect(visitor.getByRole('img', { name: 'Mapa salonów' })).toBeVisible();
  // Only Alex speaks English, and that is enough to find the salon.
  // Task Q5: the languages are folded into "Język obsługi ▾" in the row of filters.
  const languageMenu = visitor.getByTestId('filter-language').locator(':scope > summary');
  await expect(visitor.getByRole('button', { name: 'angielski' })).toBeHidden();
  await languageMenu.click();
  await visitor.getByRole('button', { name: 'angielski' }).click();
  await expect(visitor.getByRole('button', { name: 'angielski' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(languageMenu).toHaveText('Język obsługi · 1 ▾');
  await shot(visitor, 'q5-catalogue-language-menu');
  await languageMenu.click();
  await expect(visitor.getByRole('button', { name: 'angielski' })).toBeHidden();
  await expect(card.getByRole('note')).toHaveAttribute(
    'aria-label',
    'Mówimy po: polski, ukraiński, angielski',
  );
  await card.getByRole('button', { name: 'Pokaż na mapie' }).click();
  await shot(visitor, '00a-catalogue');
  // Task 192: several languages at once - Ukrainian or English finds the salon (Alex speaks English).
  await languageMenu.click();
  // Owner 01.01.2027: no specialist speaks these, so they are not offered (Russian is only in the
  // salon's own old list).
  for (const nobody of ['rosyjski', 'białoruski', 'wietnamski'])
    await expect(visitor.getByRole('button', { name: nobody })).toHaveCount(0);
  await visitor.getByRole('button', { name: 'ukraiński' }).click();
  for (const name of [/^ukraiński \(\d+\)$/, /^angielski \(\d+\)$/])
    await expect(visitor.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
  await expect(card).toBeVisible();
  await shot(visitor, '192-catalogue-languages-or');
  // The choice stays on this device.
  await visitor.reload();
  await expect(languageMenu).toHaveText('Język obsługi · 2 ▾');
  await languageMenu.click();
  await expect(visitor.getByRole('button', { name: /^ukraiński/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(card).toBeVisible();
  // A remembered language nobody speaks any more stays, so it can be taken off.
  await visitor.evaluate(() => localStorage.setItem('beauty.catalogue.languages', '["be"]'));
  await visitor.reload();
  await languageMenu.click();
  await expect(visitor.getByRole('button', { name: /^białoruski/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(visitor.getByText('Nie ma jeszcze salonów z tym językiem.')).toBeVisible();
  await visitor.getByRole('button', { name: 'Wyczyść' }).click();
  await expect(visitor.getByRole('button', { name: 'Wszystkie języki' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(languageMenu).toHaveText('Język obsługi ▾');
  await languageMenu.click();
  await card.getByRole('link', { name: 'Umów wizytę' }).click();
  await expect(visitor).toHaveURL(new RegExp(`/pl/b/${location.slug}$`));
  await expect(visitor.getByRole('heading', { name: 'Gestalt Barbershop' })).toBeVisible();
  await finder.close();

  // ── The client books on a phone ────────────────────────────────────────
  const phone = await browser.newContext({ viewport: PHONE, locale: 'pl-PL', isMobile: true });
  const client = await phone.newPage();
  await client.goto(`/pl/b/${location.slug}`);
  await expect(client.getByRole('heading', { name: 'Gestalt Barbershop' })).toBeVisible();
  // Languages of the salon under the address.
  await expect(
    client.getByRole('note', { name: 'Mówimy po: polski, ukraiński, angielski' }),
  ).toBeVisible();
  // Task Q5 (N36): the salon's details are folded into "O salonie ▸" — on a 390 px phone the
  // first service is seen without scrolling.
  await expect(client.getByText('Kawa i parking dla klientów.')).toBeHidden();
  await expect(client.getByRole('button', { name: /Strzyżenie męskie/ }).first()).toBeInViewport();
  await shot(client, '01-client-services');
  // Salon profile: description, map link, opening hours from the team's schedules.
  await client.getByTestId('salon-more').locator(':scope > summary').click();
  await expect(client.getByText('Kawa i parking dla klientów.')).toBeVisible();
  await expect(client.getByRole('link', { name: 'Pokaż na mapie' })).toHaveAttribute(
    'href',
    'https://www.google.com/maps/search/?api=1&query=' +
      encodeURIComponent('ul. Józefa Bema 91, 01-233 Warszawa'),
  );
  await expect(client.locator('.opening-hours summary')).toContainText(
    'Godziny otwarcia · dziś 08:00–21:00',
  );
  await client.locator('.opening-hours summary').click();
  await expect(client.locator('.opening-hours tr')).toHaveCount(7);
  await expect(client.getByRole('rowheader', { name: 'poniedziałek' })).toBeVisible();
  await expect(client.locator('.opening-hours tr[data-today] td')).toHaveText('08:00–21:00');
  await shot(client, '00-client-salon-profile');
  await client.locator('.opening-hours summary').click();
  await client.getByTestId('salon-more').locator(':scope > summary').click();

  await client.getByRole('button', { name: /Strzyżenie męskie/ }).click();
  // Each specialist with their own languages.
  await expect(client.getByRole('button', { name: /Kasia/ })).toContainText('UA');
  await expect(client.getByRole('button', { name: /Alex/ })).toContainText('EN');
  // And what they do: the main specialty first.
  await expect(client.getByRole('button', { name: /Kasia/ }).locator('.c-specialty')).toHaveText(
    'Barber, Fryzjer',
  );
  await expect(client.getByRole('button', { name: /Alex/ }).locator('.c-specialty')).toHaveCount(0);
  // Task 12: everyone's nearest free time — today, tomorrow or the day it is.
  const nearestFree = /^(Dziś wolne od|Jutro wolne od|Najbliższy wolny termin: .+,) \d\d:\d\d$/;
  await expect(client.getByRole('button', { name: /Kasia/ }).locator('.c-free')).toHaveText(
    nearestFree,
  );
  await expect(
    client.getByRole('button', { name: /Dowolny specjalista/ }).locator('.c-free'),
  ).toHaveText(nearestFree);
  await shot(client, '02-client-staff');
  // Task 81: "Mówi po" — only the specialists who speak the language (PL is spoken by all: no chip).
  // Task Q5: folded into "Mówi po ▸" — most clients book without it.
  await client.locator('.speaks-fold > summary').click();
  const speaks = client.getByRole('group', { name: 'Mówi po' });
  await expect(speaks.getByRole('button')).toHaveText(['Wszyscy', 'UA ukraiński', 'EN angielski']);
  await speaks.getByRole('button', { name: 'Mówi po: angielski' }).click();
  await expect(client.getByRole('button', { name: /Alex/ })).toBeVisible();
  await expect(client.getByRole('button', { name: /Kasia/ })).toHaveCount(0);
  await expect(client.getByRole('button', { name: /Dowolny specjalista/ })).toHaveCount(0);
  await shot(client, '02l-client-staff-speaks-en');
  // Task 192: Ukrainian or English - everyone speaking either of them (Alex stays).
  await speaks.getByRole('button', { name: 'Mówi po: ukraiński' }).click();
  await expect(speaks.getByRole('button', { name: 'Mówi po: ukraiński' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(speaks.getByRole('button', { name: 'Mówi po: angielski' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(client.getByRole('button', { name: /Alex/ })).toBeVisible();
  await shot(client, '192b-client-staff-speaks-or');
  await speaks.getByRole('button', { name: 'Wszyscy' }).click();
  await expect(client.getByRole('button', { name: /Kasia/ })).toBeVisible();
  await client.getByRole('button', { name: /Kasia/ }).click();
  await expect(client.locator('.times button').first()).toBeVisible();
  await shot(client, '03-client-times');
  await client.locator('.times button').first().click();

  await expect(client.getByText(/Termin czeka na Ciebie/)).toBeVisible();
  // Task 688 (errors at the field): "Wyślij kod" with nothing typed — each field says what is
  // missing under it (no browser bubble, no line on top), the cursor on the first one.
  await client.getByRole('button', { name: 'Wyślij kod' }).click();
  await expect(client.locator('#name-error')).toHaveText('Podaj imię.');
  await expect(client.getByText('Sprawdź numer telefonu.')).toBeVisible();
  await expect(client.locator('#email-error')).toHaveText('Sprawdź adres e-mail.');
  await expect(client.locator('#terms-error')).toHaveText('Zaakceptuj regulamin, aby kontynuować.');
  await expect(client.locator('#booking-name')).toBeFocused();
  await expect(client.locator('.alert')).toHaveCount(0);
  await shot(client, '688-booking-details-field-errors');
  await client.getByLabel('Imię i nazwisko').fill('Anna Kowalska');
  await expect(client.locator('#name-error')).toHaveCount(0);
  // Launch task L5: the salon's country code comes first; another country replaces the code.
  const country = client.getByLabel('Kod kraju');
  await expect(country).toHaveValue('PL');
  await expect(country.locator('option').first()).toHaveText('Polska +48');
  await expect(client.getByLabel('Telefon')).toHaveValue('+48 ');
  await country.selectOption('UA');
  await expect(client.getByLabel('Telefon')).toHaveValue('+380 ');
  await client.getByLabel('Telefon').fill('+380 50 123 45 67');
  await shot(client, '68-client-phone-country');
  await country.selectOption('PL');
  await expect(client.getByLabel('Telefon')).toHaveValue('+48 50 123 45 67');
  await client.getByLabel('Telefon').fill('600 100 200');
  // Task 608: a typo in the address is noticed on the code step and fixed there.
  await client.getByLabel('E-mail').fill(CLIENT.replace('@', '.typo@'));
  await client.getByLabel(/Akceptuję regulamin rezerwacji/).check();
  await expect(client.locator('#terms-error')).toHaveCount(0);
  await shot(client, '04-client-details');
  // Launch task L1: the consent links to the salon's own booking terms and privacy policy.
  await expect(client.getByRole('link', { name: 'regulamin rezerwacji' })).toHaveAttribute(
    'href',
    `/pl/b/${location.slug}/regulamin`,
  );
  await expect(client.getByRole('link', { name: 'politykę prywatności' })).toHaveAttribute(
    'href',
    `/pl/b/${location.slug}/privacy`,
  );
  const termsPage = await client.context().newPage();
  await termsPage.goto(`/pl/b/${location.slug}/regulamin`);
  await expect(termsPage.getByRole('heading', { name: 'Regulamin rezerwacji' })).toBeVisible();
  await expect(termsPage.getByText('Zmiany do 2 godzin przed wizytą.')).toBeVisible();
  await shot(termsPage, '66-client-booking-terms');
  await termsPage.close();
  await client.getByRole('button', { name: 'Wyślij kod' }).click();

  // Task 608: "Popraw e-mail lub telefon" goes back to the details with everything kept.
  await expect(
    client.getByText(`Wysłaliśmy 6 cyfr na ${CLIENT.replace('@', '.typo@')}.`),
  ).toBeVisible();
  await shot(client, '608-client-code-fix-contact');
  await client.getByRole('button', { name: 'Popraw e-mail lub telefon' }).click();
  await expect(client.getByLabel('E-mail')).toHaveValue(CLIENT.replace('@', '.typo@'));
  await expect(client.getByLabel('Telefon')).toHaveValue(/600 100 200/);
  await client.getByLabel('E-mail').fill(CLIENT);
  await client.getByRole('button', { name: 'Wyślij kod' }).click();
  await expect(client.getByText(`Wysłaliśmy 6 cyfr na ${CLIENT}.`)).toBeVisible();

  const codeMail = await waitForEmail(CLIENT, /Kod potwierdzenia/);
  const code = /\b(\d{6})\b/.exec(codeMail.text)![1]!;
  await client.getByLabel('Kod z e-maila').fill(code);
  await shot(client, '05-client-code');
  // Task 80: the optional wishes — one tap, a short note. Task Q5: folded under "Potwierdź
  // wizytę", so the button stands right under the code.
  await expect(client.getByRole('region', { name: 'Twoje życzenia' })).toBeHidden();
  await client.getByText('+ Dodaj życzenie').click();
  const wishStep = client.getByRole('region', { name: 'Twoje życzenia' });
  await client.setViewportSize({ width: 320, height: 844 });
  await wishStep.getByRole('button', { name: 'Cola' }).click();
  await expect(wishStep.getByRole('button', { name: 'Cola' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await client.setViewportSize(PHONE);
  await wishStep.getByRole('button', { name: /Wolę ciszę/ }).click();
  await expect(wishStep.getByRole('button', { name: /Wolę ciszę/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await wishStep
    .getByLabel('Coś, o czym specjalista powinien wiedzieć?')
    .fill('Wrażliwa skóra głowy');
  await wishStep.scrollIntoViewIfNeeded();
  await shot(client, '05w-client-wishes');
  await client.getByRole('button', { name: 'Potwierdź wizytę' }).click();
  await expect(client.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
  // Task 180d: the email code made the account and signed the client in on this phone.
  await expect(client.getByTestId('account-ready')).toContainText(
    'Masz teraz konto — wszystkie wizyty w „Moje wizyty”.',
  );
  await shot(client, '06-client-done');
  // Task 417: the account made at booking can save the salon right away (and take it off).
  await client.getByRole('button', { name: '♡ Dodaj do ulubionych' }).click();
  await expect(client.getByRole('button', { name: 'Usuń z ulubionych' })).toHaveText(
    '♥ W ulubionych',
  );
  await shot(client, '417-client-done-favorite');
  await client.getByRole('button', { name: 'Usuń z ulubionych' }).click();
  await expect(client.getByRole('button', { name: '♡ Dodaj do ulubionych' })).toBeVisible();
  // Task 413: "Udostępnij wizytę" right after booking (the test stands in for the share sheet).
  await client.evaluate(() => {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: ShareData) => {
        (window as unknown as { shared?: ShareData }).shared = data;
      },
    });
  });
  await client.getByRole('button', { name: 'Udostępnij wizytę' }).click();
  expect(
    await client.evaluate(() => (window as unknown as { shared?: ShareData }).shared?.text),
  ).toMatch(/^Moja wizyta: Strzyżenie męskie u Kasia — .+ul\. Józefa Bema 91, Warszawa\. Dojazd: /);
  // Task 360: "Jak dojechać" — Google Maps directions with the salon's name and address.
  const doneDirections = new URL(
    (await client.getByRole('link', { name: 'Jak dojechać' }).getAttribute('href'))!,
  );
  expect(doneDirections.pathname).toBe('/maps/dir/');
  expect(doneDirections.searchParams.get('destination')).toMatch(
    /, ul\. Józefa Bema 91, \S+ Warszawa$/,
  );

  // ── Emails ─────────────────────────────────────────────────────────────
  const confirmation = await waitForEmail(CLIENT, /Wizyta potwierdzona/);
  expect(confirmation.text).toContain('Strzyżenie męskie');
  expect(confirmation.text).toContain('Kasia');
  await waitForEmail(OWNER, /Nowa rezerwacja online/);
  await waitForEmail(KASIA, /Nowa rezerwacja online/);

  // The "manage" link from the email works.
  const manageLink = /(\/pl\/m\/\S+)/.exec(confirmation.text)![1]!;
  await client.goto(manageLink);
  await expect(client.getByText('Potwierdzona')).toBeVisible();
  await shot(client, '07-client-manage');
  // The visit link has "Jak dojechać" too (task 360).
  const manageDirections = client.getByRole('link', { name: 'Jak dojechać' });
  await expect(manageDirections).toHaveAttribute('target', '_blank');
  expect(
    new URL((await manageDirections.getAttribute('href'))!).searchParams.get('destination'),
  ).toMatch(/Warszawa$/);
  await manageDirections.scrollIntoViewIfNeeded();
  await shot(client, '360-client-manage-directions');
  // Task 412: "Udostępnij wizytę" — when and where, with the route (the test stands in for the
  // phone's share sheet).
  await client.evaluate(() => {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: ShareData) => {
        (window as unknown as { shared?: ShareData }).shared = data;
      },
    });
  });
  await client.getByRole('button', { name: 'Udostępnij wizytę' }).click();
  const sharedVisit = await client.evaluate(
    () => (window as unknown as { shared?: ShareData }).shared,
  );
  expect(sharedVisit?.text).toMatch(
    /^Moja wizyta: Strzyżenie męskie u Kasia — .+, godz\. \d{2}:\d{2}\. Gestalt Barbershop, .+Warszawa\. Dojazd: https:\/\/www\.google\.com\/maps\/dir\//,
  );
  // "Add to calendar" (task 20): the email and the page give the visit as an .ics file.
  expect(confirmation.text).toContain('Dodaj do kalendarza:');
  const calendarLink = client.getByRole('link', { name: 'Dodaj do kalendarza' });
  const icsHref = (await calendarLink.getAttribute('href'))!;
  expect(icsHref).toMatch(/\/v1\/public\/appointments\/\S+\/calendar\.ics$/);
  const icsFile = await client.request.get(icsHref);
  expect(icsFile.headers()['content-type']).toContain('text/calendar');
  expect(await icsFile.text()).toContain('SUMMARY:Strzyżenie męskie');
  // The wishes can be changed by the link until the visit.
  const wishEdit = client.getByRole('form', { name: 'Twoje życzenia' });
  await expect(wishEdit.getByRole('button', { name: /Wolę ciszę/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(wishEdit.getByLabel('Coś, o czym specjalista powinien wiedzieć?')).toHaveValue(
    'Wrażliwa skóra głowy',
  );
  await shot(client, '07w-client-manage-wishes');
  // Task 775 (owner's rule: errors where the action is): a refused "Zapisz życzenia" is said
  // under that button, not above the questions; the answers stay as chosen.
  await client.route('**/wishes', (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        })
      : route.fallback(),
  );
  const saveWishes = wishEdit.getByRole('button', { name: 'Zapisz życzenia' });
  await saveWishes.click();
  await expect(wishEdit.locator('.field-error')).toHaveText('Zbyt wiele prób. Odczekaj chwilę.');
  await expect(saveWishes).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(wishEdit.locator('.alert')).toHaveCount(0);
  await expect(wishEdit.getByLabel('Coś, o czym specjalista powinien wiedzieć?')).toHaveValue(
    'Wrażliwa skóra głowy',
  );
  await saveWishes.scrollIntoViewIfNeeded();
  await shot(client, '775-manage-wishes-save-error');
  await client.unroute('**/wishes');
  // Changing an answer takes the error away.
  const wishNote = wishEdit.getByLabel('Coś, o czym specjalista powinien wiedzieć?');
  await wishNote.fill('');
  await expect(wishEdit.locator('.field-error')).toHaveCount(0);
  await wishNote.fill('Wrażliwa skóra głowy');
  // Moving asks first: a tap on a time only proposes it, "Nie" keeps the old time (owner test T11).
  await client.getByRole('button', { name: 'Zmień termin' }).click();
  // The button gave way to the times: keyboard focus went with it (task 597).
  await expect(client.getByRole('region', { name: 'Zmień termin' })).toBeFocused();
  await client.locator('.times button').first().click();
  const moveConfirm = client.getByRole('alertdialog');
  await expect(moveConfirm).toContainText('Przenieść wizytę na');
  await shot(client, '07a-client-move-confirm');
  await moveConfirm.getByRole('button', { name: 'Nie', exact: true }).click();
  await expect(moveConfirm).toBeHidden();
  await expect(client.getByText('Termin zmieniony.')).toBeHidden();
  // Task 720 (owner's rule: errors at the field): the time went to someone else meanwhile — it is
  // said inside "Zmień termin", by the times, the proposal closes and the free times are asked again.
  let timesAsked = 0;
  await client.route('**/v1/public/locations/*/availability?*', (route) => {
    timesAsked += 1;
    return route.continue();
  });
  await client.route('**/reschedule', (route) =>
    route.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN', message: 'taken' } } }),
  );
  await client.locator('.times button').first().click();
  await moveConfirm.getByRole('button', { name: 'Tak, przenieś' }).click();
  const movePanel = client.getByRole('region', { name: 'Zmień termin' });
  await expect(movePanel.getByRole('alert')).toHaveText(
    'Ten termin właśnie się zajął. Wybierz inny.',
  );
  await expect(moveConfirm).toBeHidden();
  await expect.poll(() => timesAsked).toBe(1);
  await expect(movePanel.locator('.times button').first()).toBeVisible();
  await shot(client, '720-client-move-slot-taken');
  // Task 833 (owner's rule: errors where the action is): any other refusal of "Tak, przenieś" is
  // said under that button; the proposed time stays, and "Nie" takes the error away.
  await client.unroute('**/reschedule');
  await client.route('**/reschedule', (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } }),
  );
  await movePanel.locator('.times button').first().click();
  await moveConfirm.getByRole('button', { name: 'Tak, przenieś' }).click();
  await expect(moveConfirm.locator('#manage-move-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(
    moveConfirm.getByRole('button', { name: 'Tak, przenieś' }),
  ).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(movePanel.locator('.alert')).toHaveCount(0);
  await shot(client, '833-client-move-error');
  await moveConfirm.getByRole('button', { name: 'Nie', exact: true }).click();
  await expect(client.locator('#manage-move-error')).toHaveCount(0);
  // Back on the visit, the panel's error went with it.
  await movePanel.getByRole('button', { name: 'Wstecz' }).click();
  await expect(client.locator('.alert')).toBeHidden();
  // "Odwołaj wizytę": the answer stands under "Tak, odwołaj" (task 833), not at the top of the
  // page; the reason stays.
  await client.route('**/cancel', (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } }),
  );
  await client.getByRole('button', { name: 'Odwołaj wizytę' }).click();
  const cancelPanel = client.getByRole('form', { name: 'Odwołaj wizytę' });
  await cancelPanel.getByLabel('Powód').fill('Choroba');
  await cancelPanel.getByRole('button', { name: 'Tak, odwołaj' }).click();
  await expect(cancelPanel.locator('#manage-cancel-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(
    cancelPanel.getByRole('button', { name: 'Tak, odwołaj' }),
  ).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(client.locator('.alert')).toHaveCount(0);
  await expect(cancelPanel.getByLabel('Powód')).toHaveValue('Choroba');
  await shot(client, '720-client-cancel-error');
  await shot(client, '833-client-cancel-error');
  await client.unrouteAll({ behavior: 'wait' });
  await client.goto(manageLink);
  await expect(client.getByText('Potwierdzona')).toBeVisible();

  // ── "My visits": the client signs in with an emailed code, no password ──
  // (on another device: the booking already signed this phone in — task 180d)
  await phone.clearCookies();
  await client.goto('/pl/c');
  await client.getByLabel('E-mail').fill(CLIENT);
  await client.getByRole('button', { name: 'Wyślij kod' }).click();
  const loginMail = await waitForEmail(CLIENT, /Kod logowania/);
  const loginCode = /\b(\d{6})\b/.exec(loginMail.text)![1]!;
  await client.getByLabel('Kod z e-maila').fill(loginCode);
  await shot(client, '07b-client-visits-code');
  await client.getByRole('button', { name: 'Zaloguj się' }).click();
  const visitRow = client.getByRole('link', { name: /Strzyżenie męskie/ });
  await expect(visitRow).toContainText('Gestalt Barbershop');
  await expect(visitRow).toContainText('Kasia');
  await shot(client, '07c-client-visits');
  await client.getByRole('button', { name: 'Historia' }).click();
  await expect(client.getByText('Tu pojawią się Twoje wcześniejsze wizyty.')).toBeVisible();
  await client.getByRole('button', { name: 'Nadchodzące' }).click();
  await client.getByRole('link', { name: /Strzyżenie męskie/ }).click();
  await expect(client.getByText('Potwierdzona')).toBeVisible();
  await expect(client.getByRole('button', { name: 'Zmień termin' })).toBeVisible();
  await shot(client, '07d-client-visit');
  // "Book again" opens the booking page at the times of the same service and staff member.
  await client.getByRole('link', { name: 'Umów ponownie' }).click();
  await expect(client.locator('.times button').first()).toBeVisible();
  await shot(client, '07e-client-book-again');
  // The session survives a reload (httpOnly cookie).
  await client.goto('/pl/c');
  await expect(client.getByText(`Zalogowano jako ${CLIENT}`)).toBeVisible();
  // "My visits" installs as its own app, separate from the salon cabinet.
  const visitsManifestHref = await client.locator('link[rel="manifest"]').getAttribute('href');
  expect(visitsManifestHref).toBe('/manifests/visits-pl.webmanifest');
  const visitsManifest = await (await client.request.get(visitsManifestHref!)).json();
  expect(visitsManifest).toMatchObject({
    id: '/c',
    name: 'VIBNI · Wizyty',
    start_url: '/pl/c',
    display: 'standalone',
  });
  await expect(client.getByRole('button', { name: 'Zainstaluj aplikację' })).toBeVisible();
  await shot(client, '07f-client-install-app');
  // Task 733 (owner's rule: errors where the action is): a failed "Pobierz moje dane" is said
  // under that button, not as a line above the visits.
  await client.route('**/v1/client/export', (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } }),
  );
  const dataButton = client.getByRole('button', { name: 'Pobierz moje dane' });
  await dataButton.click();
  await expect(dataButton).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(client.locator('#visits-download-error')).toBeVisible();
  await expect(client.locator('.alert')).toHaveCount(0);
  await dataButton.scrollIntoViewIfNeeded();
  await shot(client, '733-client-download-data-error');
  await client.unrouteAll({ behavior: 'wait' });
  // "Download my data" (GDPR): a JSON file with the card, visits and bonuses in every salon.
  const [download] = await Promise.all([
    client.waitForEvent('download'),
    client.getByRole('button', { name: 'Pobierz moje dane' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^my-data-\d{4}-\d{2}-\d{2}\.json$/);
  const myData = JSON.parse(await readFile((await download.path())!, 'utf8')) as {
    person: { email: string };
    salons: { salon: string; visits: { service: string }[] }[];
  };
  expect(myData.person.email).toBe(CLIENT);
  expect(myData.salons[0]?.visits.map((v) => v.service)).toContain('Strzyżenie męskie');
  await shot(client, '07g-client-download-data');

  // The booked day, as the salon's API sees it.
  const calendar = await json<{
    appointments: {
      date: string;
      time: string;
      start: string;
      customer: { name: string } | null;
    }[];
  }>(
    await request.get(`${base}/calendar`, {
      headers: owner,
      params: { from: day(-1), to: day(21) },
    }),
  );
  const visit = calendar.appointments.find((a) => a.customer?.name === 'Anna Kowalska');
  expect(visit, 'appointment in the salon calendar').toBeTruthy();

  await client.goto(`${manageLink}?action=confirm&start=${encodeURIComponent(visit!.start)}`);
  await expect(client.getByText('✓ Wizyta potwierdzona', { exact: true })).toBeVisible();

  // ── The owner's calendar on a computer ────────────────────────────────
  await ownerPage.goto(`/pl/app/calendar?date=${visit!.date}`);
  const booked = ownerPage.getByRole('button', { name: /Anna Kowalska/ });
  await expect(booked.getByRole('img', { name: 'Potwierdzone przez klienta' })).toHaveText('✓');
  await shot(ownerPage, '08-owner-calendar');
  await booked.click();
  await expect(ownerPage.getByRole('dialog')).toContainText('+48600100200');
  await expect(ownerPage.getByRole('dialog')).toContainText('✓ Potwierdzone przez klienta');
  await shot(ownerPage, '09-owner-appointment');
  // The specialist sees the wishes on top of the visit: 🤫 and the note.
  const wishesCard = ownerPage.getByRole('region', { name: 'Życzenia klienta' });
  await expect(wishesCard).toContainText('Cola');
  expect(await naturalSize(wishesCard.locator('img'))).toEqual([256, 256]);
  await expect(wishesCard).toContainText('🤫 Woli ciszę');
  await expect(wishesCard).toContainText('Wrażliwa skóra głowy');
  await shot(ownerPage, '09w-owner-visit-wishes');
  // Task 831 (owner's rule: errors where the action is): a refused "Odwołaj" is said under that
  // button, not in a box under the time at the top of the card; the reason stays.
  const visitCard = ownerPage.getByRole('dialog');
  const cancelPost = (url: URL) => url.pathname.endsWith('/cancel');
  await ownerPage.route(cancelPost, (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } }),
  );
  await visitCard.getByRole('button', { name: 'Odwołaj wizytę' }).click();
  await visitCard.getByLabel('Powód odwołania').fill('Test');
  await visitCard.getByRole('button', { name: 'Odwołaj', exact: true }).click();
  await expect(visitCard.locator('#visit-cancel-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(
    visitCard.getByRole('button', { name: 'Odwołaj', exact: true }),
  ).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(visitCard.locator('.alert')).toHaveCount(0);
  await expect(visitCard.getByLabel('Powód odwołania')).toHaveValue('Test');
  await shot(ownerPage, '831-visit-cancel-error');
  await ownerPage.unroute(cancelPost);
  await ownerPage.keyboard.press('Escape');

  // The owner books a walk-in for Ola through the form.
  await ownerPage
    .getByRole('button', { name: /Nowa wizyta/ })
    .first()
    .click();
  const dialog = ownerPage.getByRole('dialog');
  // Task 694: no service chosen — said under "Usługa", not in the browser's bubble.
  await dialog.getByRole('button', { name: 'Zapisz wizytę' }).click();
  await expect(dialog.getByLabel('Usługa')).toBeFocused();
  await expect(dialog.getByLabel('Usługa')).toHaveAccessibleDescription(/Uzupełnij to pole\.$/);
  await shot(ownerPage, '694-new-visit-service-error');
  await dialog.getByLabel('Usługa').selectOption(services[2]!.id);
  await expect(dialog.locator('.field-error')).toHaveCount(0);
  await dialog.getByLabel('Specjalista').selectOption(staffIds[1]!);
  await dialog.getByLabel('Data').fill(visit!.date);
  await dialog.getByLabel('Godzina').fill('20:00');
  // Task 672: a blank name and a wrong phone are said under their own fields.
  await dialog.getByLabel('Imię i nazwisko').fill('   ');
  await dialog.getByLabel('Telefon').fill('+48 6');
  await dialog.getByRole('button', { name: 'Zapisz wizytę' }).click();
  await expect(dialog.getByLabel('Imię i nazwisko')).toBeFocused();
  await expect(dialog.getByLabel('Imię i nazwisko')).toHaveAccessibleDescription(
    /Uzupełnij to pole\.$/,
  );
  await shot(ownerPage, '672-new-visit-name-error');
  await dialog.getByLabel('Imię i nazwisko').fill('Jan Kowalski');
  await dialog.getByRole('button', { name: 'Zapisz wizytę' }).click();
  await expect(dialog.getByLabel('Telefon')).toHaveAccessibleDescription(
    /Sprawdź numer telefonu\.$/,
  );
  await expect(dialog.getByLabel('Telefon')).toBeFocused();
  await expect(dialog.locator('.alert')).toHaveCount(0);
  await shot(ownerPage, '672-new-visit-phone-error');
  await dialog.getByLabel('Telefon').fill('+48 600 200 300');
  await expect(dialog.locator('.field-error')).toHaveCount(0);
  await shot(ownerPage, '10-owner-new-appointment');
  // Task 830 (owner's rule: errors where the action is): a refusal that names no field is said
  // under "Zapisz wizytę", not as a box at the top of the form; what was typed stays.
  const newVisitPost = (url: URL) => url.pathname.endsWith('/appointments');
  await ownerPage.route(newVisitPost, (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        })
      : route.fallback(),
  );
  await dialog.getByRole('button', { name: 'Zapisz wizytę' }).click();
  await expect(dialog.locator('#new-item-save-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(dialog.getByRole('button', { name: 'Zapisz wizytę' })).toHaveAccessibleDescription(
    /Zbyt wiele prób\. Odczekaj chwilę\.$/,
  );
  await expect(dialog.locator('.alert')).toHaveCount(0);
  await expect(dialog.getByLabel('Imię i nazwisko')).toHaveValue('Jan Kowalski');
  await dialog.getByRole('button', { name: 'Zapisz wizytę' }).scrollIntoViewIfNeeded();
  await shot(ownerPage, '830-new-visit-save-error');
  await ownerPage.unroute(newVisitPost);
  await dialog.getByRole('button', { name: 'Zapisz wizytę' }).click();
  await expect(ownerPage.getByRole('button', { name: /Jan Kowalski/ })).toBeVisible();
  await shot(ownerPage, '11-owner-calendar-after');

  // Owner's test 03.11 (T6): a client came without a booking yesterday — the visit is entered
  // afterwards, straight away as "came" and "paid".
  const yesterday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(
    Date.now() - 24 * 60 * 60_000,
  );
  await ownerPage
    .getByRole('button', { name: /Nowa wizyta/ })
    .first()
    .click();
  const walkIn = ownerPage.getByRole('dialog');
  await walkIn.getByLabel('Usługa').selectOption(services[2]!.id);
  await walkIn.getByLabel('Specjalista').selectOption(staffIds[1]!);
  await walkIn.getByLabel('Data').fill(yesterday);
  await walkIn.getByLabel('Godzina').fill('10:00');
  await walkIn.getByLabel('Imię i nazwisko').fill('Piotr Wiśniewski');
  await walkIn.getByLabel('Telefon').fill('+48 600 200 301');
  await expect(walkIn.getByTestId('walk-in-note')).toContainText('zapisana jako odbyta');
  await walkIn.getByLabel(/Klient już zapłacił/).check();
  await shot(ownerPage, '52-owner-walk-in-past');
  await walkIn.getByRole('button', { name: 'Zapisz wizytę' }).click();
  await expect(walkIn).toBeHidden();
  await ownerPage.goto(`/pl/app/calendar?date=${yesterday}`);
  await ownerPage.getByRole('button', { name: /Piotr Wiśniewski/ }).click();
  await expect(ownerPage.getByRole('dialog')).toContainText('Odbyła się');
  await expect(ownerPage.getByRole('dialog')).toContainText('Opłacon');
  await shot(ownerPage, '53-owner-walk-in-card');
  await ownerPage.keyboard.press('Escape');

  // Launch task L4: Ola's visits still kept in Booksy — the same time blocked every week. The
  // first week already has Jan Kowalski at 20:00, so that day stays free and is named.
  const weekLater = (date: string, weeks: number) =>
    new Date(Date.parse(`${date}T12:00:00Z`) + weeks * 7 * 24 * 60 * 60_000)
      .toISOString()
      .slice(0, 10);
  await ownerPage.goto(`/pl/app/calendar?date=${visit!.date}`);
  await ownerPage
    .getByRole('button', { name: /Nowa wizyta/ })
    .first()
    .click();
  const weekly = ownerPage.getByRole('dialog');
  await weekly.getByRole('button', { name: 'Zablokuj czas' }).click();
  await weekly.getByLabel('Pracownik').selectOption(staffIds[1]!);
  await weekly.getByLabel('Początek · Data').fill(visit!.date);
  await weekly
    .getByRole('combobox', { name: 'Początek', exact: true })
    .selectOption(String(19 * 60 + 30));
  // Task 672: "Do" before "Od" is said under "Do", before anything is sent (the error under it
  // becomes part of its label, so the field is found by its place).
  const blockTo = weekly.getByRole('combobox', { name: 'Koniec', exact: true });
  await blockTo.selectOption(String(19 * 60));
  await weekly.getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(blockTo).toBeFocused();
  await expect(blockTo).toHaveAccessibleDescription(/Godzina „Do” musi być późniejsza niż „Od”\.$/);
  await shot(ownerPage, '672-block-time-to-error');
  await blockTo.selectOption(String(20 * 60 + 15));
  await expect(weekly.locator('.field-error')).toHaveCount(0);
  await weekly.getByLabel('Powód (opcjonalnie)').fill('Booksy');
  await weekly.getByLabel('Powtarzaj co tydzień').check();
  // Task 694: more weeks than allowed — said under the field.
  await weekly.getByLabel('Przez ile tygodni').fill('30');
  await weekly.getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(weekly.getByLabel('Przez ile tygodni')).toBeFocused();
  await expect(weekly.getByLabel('Przez ile tygodni')).toHaveAccessibleDescription(
    /Wpisz liczbę od 2 do 26\.$/,
  );
  await shot(ownerPage, '694-block-weeks-error');
  await weekly.getByLabel('Przez ile tygodni').fill('3');
  await weekly.getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(weekly.getByRole('status')).toContainText('Zablokowano 2.');
  await shot(ownerPage, '70-owner-weekly-block');
  await weekly.getByRole('button', { name: 'Gotowe' }).click();
  await expect(weekly).toBeHidden();
  await ownerPage.goto(`/pl/app/calendar?date=${weekLater(visit!.date, 1)}`);
  await ownerPage.getByRole('button', { name: 'Booksy' }).first().click();
  const seriesSheet = ownerPage.getByRole('dialog');
  await expect(seriesSheet).toContainText('Powtarza się co tydzień');
  await shot(ownerPage, '70b-owner-weekly-block-card');
  // Task 727 (owner's rule: errors where the action is): a refused removal is said in the footer,
  // not at the top of the sheet; task 836: under the buttons, tied to the pressed one.
  await ownerPage.route('**/time-blocks/series/*', (route) =>
    route.request().method() === 'DELETE'
      ? route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        })
      : route.continue(),
  );
  await seriesSheet.getByRole('button', { name: 'Usuń całą serię' }).click();
  await expect(seriesSheet.getByRole('alert')).toHaveText('Tej operacji nie można cofnąć.');
  await seriesSheet.getByRole('button', { name: 'Usuń całą serię' }).click();
  await expect(seriesSheet.locator('.sheet-foot #block-remove-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(
    seriesSheet.getByRole('button', { name: 'Usuń całą serię' }),
  ).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(seriesSheet.getByRole('button', { name: 'Usuń blokadę' })).not.toHaveAttribute(
    'aria-describedby',
  );
  await expect(seriesSheet.locator('.alert')).toHaveCount(0);
  await shot(ownerPage, '727-block-remove-error');
  await shot(ownerPage, '836-block-remove-error');
  // Removed meanwhile on another device: the sheet closes, as after a removal, with no error.
  await ownerPage.unrouteAll({ behavior: 'wait' });
  await ownerPage.route('**/time-blocks/*', (route) =>
    route.request().method() === 'DELETE'
      ? route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'gone' } } })
      : route.continue(),
  );
  await seriesSheet.getByRole('button', { name: 'Usuń blokadę' }).click();
  await expect(seriesSheet.getByRole('alert')).toHaveText('Tej operacji nie można cofnąć.');
  await seriesSheet.getByRole('button', { name: 'Usuń blokadę' }).click();
  await expect(seriesSheet).toBeHidden();
  await ownerPage.unrouteAll({ behavior: 'wait' });
  await ownerPage.getByRole('button', { name: 'Booksy' }).first().click();
  await expect(seriesSheet).toContainText('Powtarza się co tydzień');
  await seriesSheet.getByRole('button', { name: 'Usuń całą serię' }).click();
  await expect(seriesSheet.getByRole('alert')).toHaveText('Tej operacji nie można cofnąć.');
  await seriesSheet.getByRole('button', { name: 'Usuń całą serię' }).click();
  await expect(seriesSheet).toBeHidden();
  await expect(ownerPage.getByRole('button', { name: 'Booksy' })).toHaveCount(0);
  await ownerPage.goto(`/pl/app/calendar?date=${weekLater(visit!.date, 2)}`);
  await expect(ownerPage.getByRole('button', { name: 'Booksy' })).toHaveCount(0);

  // The other sections of the cabinet (task 204: after the session has loaded).
  await ownerPage.waitForLoadState('networkidle');
  await ownerPage.goto('/pl/app/services');
  await expect(ownerPage.getByText('Strzyżenie + broda').first()).toBeVisible();
  await shot(ownerPage, '15-owner-services');
  // Owner's test 03.11 (T4): a double tap on «Zapisz» adds one service, not two;
  // (T2): an edit shows in the list at once, without reloading the page.
  await ownerPage.getByRole('button', { name: '+ Dodaj usługę' }).click();
  const serviceDialog = ownerPage.getByRole('dialog');
  await serviceDialog.getByLabel('Nazwa').fill('Golenie brzytwą');
  await serviceDialog.getByLabel('Cena (zł)').fill('60');
  await serviceDialog.getByRole('button', { name: 'Zapisz' }).dblclick();
  await expect(serviceDialog).toBeHidden();
  const shaveRow = ownerPage.getByRole('button', { name: /Golenie brzytwą/ });
  await expect(shaveRow).toHaveCount(1);
  // (T5): a new service is performed by everyone at once (clients can book it); when nobody
  // performs it, the list says clients cannot see it.
  await shaveRow.click();
  const who = ownerPage.getByRole('dialog').getByRole('group', { name: 'Kto wykonuje tę usługę?' });
  await expect(who.getByRole('checkbox')).toHaveCount(staffIds.length);
  for (const box of await who.getByRole('checkbox').all()) await expect(box).toBeChecked();
  await who.scrollIntoViewIfNeeded();
  await shot(ownerPage, '50-owner-service-who');
  // Task 62: Kasia's own price of this service; empty boxes keep the service price.
  await who.getByLabel('Cena u: Kasia').fill('75');
  // Task 70: and her own duration.
  await who.getByLabel('Czas u: Kasia (min)').fill('60');
  await shot(ownerPage, '80-owner-service-staff-price');
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Zapisz' }).click();
  await expect(ownerPage.getByRole('dialog')).toBeHidden();
  const ownPrices = await json<{
    prices: { staffId: string; priceGrosze: number }[];
    durations: { staffId: string; durationMinutes: number }[];
  }>(await request.get(`${base}/staff-prices`, { headers: owner }));
  expect(ownPrices.prices).toEqual([
    expect.objectContaining({ staffId: staffIds[0], priceGrosze: 7500 }),
  ]);
  expect(ownPrices.durations).toEqual([
    expect.objectContaining({ staffId: staffIds[0], durationMinutes: 60 }),
  ]);
  await shaveRow.click();
  await expect(who.getByLabel('Cena u: Kasia')).toHaveValue('75.00');
  await expect(who.getByLabel('Czas u: Kasia (min)')).toHaveValue('60');
  for (const box of await who.getByRole('checkbox').all()) await box.uncheck();
  await expect(who).toContainText('Nikt jej nie wykonuje');
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Zapisz' }).click();
  await expect(ownerPage.getByRole('dialog')).toBeHidden();
  await expect(shaveRow).toContainText('Nikt jej nie wykonuje — klienci jej nie widzą');
  await shot(ownerPage, '51-owner-service-no-staff');
  await shaveRow.click();
  await ownerPage.getByRole('dialog').getByLabel('Dostępna do rezerwacji').uncheck();
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Zapisz' }).click();
  await expect(shaveRow).toContainText('Ukryta');
  await shot(ownerPage, '48-owner-service-saved-once');
  // (T3): a service that was never booked can be deleted, after a confirmation.
  await shaveRow.click();
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Usuń usługę' }).click();
  await shot(ownerPage, '49-owner-service-delete');
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Tak, usuń' }).click();
  await expect(shaveRow).toHaveCount(0);
  await ownerPage.goto('/pl/app/team');
  await expect(ownerPage.getByRole('button', { name: /^Kasia/ })).toBeVisible();
  await shot(ownerPage, '16-owner-team');
  // Task 13: the owner puts Ola first — the booking page shows her first; then back again.
  const teamRows = ownerPage.locator('.list > li.orderable .list-row strong');
  await expect(teamRows).toHaveText(['Kasia', 'Ola', 'Alex']);
  await expect(ownerPage.getByRole('button', { name: 'Wyżej: Kasia' })).toBeDisabled();
  await ownerPage.getByRole('button', { name: 'Wyżej: Ola' }).click();
  await expect(teamRows).toHaveText(['Ola', 'Kasia', 'Alex']);
  await expect(ownerPage.getByRole('button', { name: 'Niżej: Ola' })).toBeEnabled();
  await shot(ownerPage, '73-owner-team-order');
  const publicStaff = async () =>
    (
      await json<{ staff: { displayName: string }[] }>(
        await request.get(`/v1/public/locations/${location.slug}`),
      )
    ).staff.map((s) => s.displayName);
  expect(await publicStaff()).toEqual(['Ola', 'Kasia', 'Alex']);
  await ownerPage.getByRole('button', { name: 'Niżej: Ola' }).click();
  await expect(teamRows).toHaveText(['Kasia', 'Ola', 'Alex']);
  await expect(ownerPage.getByRole('button', { name: 'Niżej: Ola' })).toBeEnabled();
  expect(await publicStaff()).toEqual(['Kasia', 'Ola', 'Alex']);
  await ownerPage.getByRole('button', { name: /^Ola/ }).click();
  await expect(ownerPage.getByRole('dialog')).toContainText('Godziny pracy');
  await expect(
    ownerPage.getByRole('dialog').getByRole('button', { name: 'PL polski' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    ownerPage.getByRole('dialog').getByRole('button', { name: 'EN angielski' }),
  ).toHaveAttribute('aria-pressed', 'false');
  await shot(ownerPage, '17-owner-staff-hours');
  // Task 698: an interval whose "Do" is not after "Od" is said under it, nothing is saved.
  const hours = ownerPage.getByRole('dialog').locator('.day-row input[type="time"]');
  const firstEnd = hours.nth(1);
  const firstEndBefore = await firstEnd.inputValue();
  await firstEnd.fill(await hours.nth(0).inputValue());
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(firstEnd).toBeFocused();
  await expect(firstEnd).toHaveAccessibleDescription(
    /Godzina „Do” musi być późniejsza niż „Od”\.$/,
  );
  await shot(ownerPage, '698-staff-hours-error');
  await firstEnd.fill(firstEndBefore);
  await expect(ownerPage.getByRole('dialog').locator('.field-error')).toHaveCount(0);
  // Task 814 (owner's rule: errors where the action is): a refused "Zapisz" is said under that
  // button at the bottom of the sheet, a refused photo under the photo; the sheet stays open.
  const olaDialog = ownerPage.getByRole('dialog');
  const staffOne = (url: URL) => /\/staff\/[^/]+(\/photo)?$/.test(url.pathname);
  await ownerPage.route(staffOne, (route) =>
    ['PATCH', 'PUT'].includes(route.request().method())
      ? route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        })
      : route.fallback(),
  );
  const saveOla = olaDialog.getByRole('button', { name: 'Zapisz', exact: true });
  await saveOla.click();
  await expect(olaDialog.locator('#staff-save-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(saveOla).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(olaDialog.locator('.alert')).toHaveCount(0);
  await saveOla.scrollIntoViewIfNeeded();
  await shot(ownerPage, '814-staff-save-error');
  await olaDialog
    .getByLabel('Dodaj zdjęcie')
    .setInputFiles(await testPhoto(ownerPage, 'ola.png', 1200, 1600));
  await expect(olaDialog.locator('#staff-photo-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(olaDialog.getByLabel('Dodaj zdjęcie')).toHaveAccessibleDescription(
    /Zbyt wiele prób\. Odczekaj chwilę\.$/,
  );
  await expect(olaDialog.locator('.alert')).toHaveCount(0);
  await shot(ownerPage, '814-staff-photo-error');
  await ownerPage.unroute(staffOne);
  // Ola's photo: a tall phone picture is made smaller in the browser, saved at once.
  await olaDialog
    .getByLabel('Dodaj zdjęcie')
    .setInputFiles(await testPhoto(ownerPage, 'ola.png', 1200, 1600));
  const olaPhoto = olaDialog.getByRole('img', { name: 'Zdjęcie: Ola' });
  await expect(olaPhoto).toBeVisible();
  expect(await naturalSize(olaPhoto)).toEqual([600, 800]);
  await expect(olaDialog.getByRole('button', { name: 'Usuń zdjęcie' })).toBeVisible();
  await shot(ownerPage, '33-owner-staff-photo');
  await ownerPage.keyboard.press('Escape');
  await expect(ownerPage.getByRole('button', { name: /^Ola/ }).locator('img')).toBeVisible();
  const olaRow = (
    await json<{ id: string; photoUrl: string | null }[]>(
      await request.get(`${base}/staff`, { headers: owner }),
    )
  ).find((s) => s.id === staffIds[1]);
  expect(olaRow?.photoUrl).toMatch(/^\/v1\/public\/photos\/[0-9a-f-]{36}$/);
  const olaFile = await request.get(olaRow!.photoUrl!);
  expect(olaFile.headers()['content-type']).toBe('image/jpeg');
  // Alex's specialty: one from the list and the salon's own words.
  await ownerPage.getByRole('button', { name: /^Alex/ }).click();
  const alexDialog = ownerPage.getByRole('dialog');
  await alexDialog.getByRole('button', { name: 'Masaż' }).click();
  await expect(alexDialog.getByRole('button', { name: 'Masaż' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await alexDialog.getByLabel(/Inna specjalizacja/).fill('Trycholog');
  await alexDialog.locator('.specialty-picker').scrollIntoViewIfNeeded();
  await shot(ownerPage, '38-owner-staff-specialty');
  await alexDialog.getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(ownerPage.getByRole('dialog')).toBeHidden();
  await expect(ownerPage.getByRole('button', { name: /^Alex/ })).toContainText('Masaż, Trycholog');
  const alexRow = (
    await json<{ id: string; specialties: string[]; customSpecialty: string | null }[]>(
      await request.get(`${base}/staff`, { headers: owner }),
    )
  ).find((s) => s.id === staffIds[2]);
  expect(alexRow?.specialties).toEqual(['massage']);
  expect(alexRow?.customSpecialty).toBe('Trycholog');
  await ownerPage.getByRole('button', { name: 'Dostęp i uprawnienia' }).click();
  await expect(ownerPage.getByText('Kasia Nowak')).toBeVisible();
  await ownerPage.getByRole('button', { name: /Kasia Nowak/ }).click();
  await expect(ownerPage.getByRole('dialog')).toContainText('Widzi telefon i e-mail klienta');
  await shot(ownerPage, '18-owner-permissions');
  // Task 796 (owner's rule: errors where the action is): a refused "Zapisz" of the rights is said
  // in the sheet's footer under the buttons, not at the top above the long list of rights.
  const memberSheet = ownerPage.getByRole('dialog');
  const rightsUrl = (url: URL) => /\/members\/[^/]+\/permissions$/.test(url.pathname);
  await ownerPage.route(rightsUrl, (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } }),
  );
  const saveRights = memberSheet.getByRole('button', { name: 'Zapisz', exact: true });
  await saveRights.click();
  await expect(memberSheet.locator('#member-action-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(saveRights).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(memberSheet.locator('.alert')).toHaveCount(0);
  await shot(ownerPage, '796-member-rights-save-error');
  await ownerPage.unroute(rightsUrl);
  await ownerPage.keyboard.press('Escape');
  await ownerPage.goto('/pl/app/clients');
  await ownerPage.getByRole('button', { name: /Anna Kowalska/ }).click();
  await expect(ownerPage.getByRole('dialog')).toContainText('Strzyżenie męskie');
  await shot(ownerPage, '19-owner-client');
  // Task 98: the card sums up how the client comes — visits, no-shows, cancellations, paid total.
  const summary = ownerPage.getByTestId('client-summary');
  await summary.scrollIntoViewIfNeeded();
  await expect(summary).toContainText('Podsumowanie');
  await expect(summary).toContainText('Nieobecności');
  await expect(summary).toContainText('Zaplanowane');
  await expect(summary).toContainText('Zapłacono łącznie');
  await shot(ownerPage, '19a-owner-client-summary');
  await ownerPage.keyboard.press('Escape');
  // Task 21: the owner downloads all clients as a CSV file for Excel.
  const [csv] = await Promise.all([
    ownerPage.waitForEvent('download'),
    ownerPage.getByRole('button', { name: 'Eksportuj CSV' }).click(),
  ]);
  expect(csv.suggestedFilename()).toMatch(/^klienci-\d{4}-\d{2}-\d{2}\.csv$/);
  const csvText = (await readFile(await csv.path())).toString('utf8');
  expect(csvText.startsWith('\uFEFF"Imię i nazwisko";"Telefon"')).toBe(true);
  expect(csvText).toContain('"Anna Kowalska"');
  await shot(ownerPage, '75-owner-clients-export');
  // Task 140: "who hasn't been for a while" — Anna has a visit booked, so she is not on the list.
  await ownerPage.getByLabel('Kto dawno nie był').selectOption({ label: 'Nie byli od 30 dni' });
  await expect(ownerPage.getByText(/Ofertę wysyłaj tylko osobom ze zgodą/)).toBeVisible();
  await expect(ownerPage.getByRole('button', { name: /Anna Kowalska/ })).toHaveCount(0);
  await shot(ownerPage, '75a-owner-clients-inactive');
  // Task 275: with a filter on, the file holds only the clients of the list (Anna is not on it).
  const [listCsv] = await Promise.all([
    ownerPage.waitForEvent('download'),
    ownerPage.getByRole('button', { name: 'Eksportuj tę listę (CSV)' }).click(),
  ]);
  const listText = (await readFile(await listCsv.path())).toString('utf8');
  expect(listText.startsWith('\uFEFF"Imię i nazwisko"')).toBe(true);
  expect(listText).not.toContain('"Anna Kowalska"');
  await shot(ownerPage, '275-owner-clients-export-list');
  await ownerPage.getByLabel('Kto dawno nie był').selectOption({ label: 'Wszyscy klienci' });
  await expect(ownerPage.getByRole('button', { name: /Anna Kowalska/ })).toBeVisible();
  await expect(ownerPage.getByRole('button', { name: 'Eksportuj CSV' })).toBeVisible();
  // Task 827 (owner's rule: errors where the action is): a refused CSV is said right under the
  // export button, not in the box above the list.
  await ownerPage.route('**/customers/export.csv*', (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } }),
  );
  await ownerPage.getByRole('button', { name: 'Eksportuj CSV' }).click();
  await expect(ownerPage.locator('#clients-csv-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(
    ownerPage.getByRole('button', { name: 'Eksportuj CSV' }),
  ).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(ownerPage.locator('.page .alert')).toHaveCount(0);
  await shot(ownerPage, '827-owner-clients-csv-error');
  await ownerPage.unroute('**/customers/export.csv*');
  // GDPR (task 21): the owner downloads a client's data and erases them on request.
  await json(
    await request.post(`/v1/organizations/${org.id}/customers`, {
      headers: owner,
      data: { name: 'Ewa Usuwana', phone: '+48600999888', email: 'ewa.rodo@example.com' },
    }),
  );
  await ownerPage.reload();
  await ownerPage.getByRole('button', { name: /Ewa Usuwana/ }).click();
  const ewaDialog = ownerPage.getByRole('dialog');
  await expect(ewaDialog).toContainText('Dane osobowe (RODO)');
  const [exported] = await Promise.all([
    ownerPage.waitForEvent('download'),
    ewaDialog.getByRole('button', { name: 'Pobierz dane klienta' }).click(),
  ]);
  expect(exported.suggestedFilename()).toMatch(/^client-.+\.json$/);
  // Task 780 (owner's rule: errors where the action is): a refused "Tak, usuń dane" is said under
  // "Usuń dane klienta", not as a box above both buttons; the client stays.
  await ownerPage.route('**/anonymize', (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } }),
  );
  await ewaDialog.getByRole('button', { name: 'Usuń dane klienta' }).click();
  await ewaDialog.getByRole('button', { name: 'Tak, usuń dane' }).click();
  const eraseButton = ewaDialog.getByRole('button', { name: 'Usuń dane klienta' });
  await expect(eraseButton).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(ewaDialog.locator('.field-error')).toHaveText('Zbyt wiele prób. Odczekaj chwilę.');
  await expect(ewaDialog.locator('.alert')).toHaveCount(0);
  await eraseButton.scrollIntoViewIfNeeded();
  await shot(ownerPage, '780-client-erase-error');
  await ownerPage.unroute('**/anonymize');
  await eraseButton.click();
  await expect(ewaDialog.locator('.field-error')).toHaveCount(0);
  await expect(ewaDialog.getByRole('alertdialog')).toContainText('zostaną usunięte na zawsze');
  await shot(ownerPage, '78-owner-client-erase');
  await ewaDialog.getByRole('button', { name: 'Tak, usuń dane' }).click();
  await expect(ownerPage.getByRole('dialog')).toBeHidden();
  await expect(ownerPage.getByRole('button', { name: /Ewa Usuwana/ })).toHaveCount(0);
  await expect(ownerPage.getByRole('button', { name: /Anna Kowalska/ })).toBeVisible();
  await ownerPage.goto('/pl/app/notifications');
  await expect(ownerPage.getByText('Nowa rezerwacja online').first()).toBeVisible();
  await shot(ownerPage, '20-owner-notifications');
  // Task 797 (owner's rule: errors where the action is): a refused "Oznacz wszystkie jako
  // przeczytane" is said under that button (before, nothing was shown at all).
  const readAllUrl = '**/v1/me/notifications/read';
  await ownerPage.route(readAllUrl, (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } }),
  );
  const markAll = ownerPage.getByRole('button', { name: 'Oznacz wszystkie jako przeczytane' });
  await markAll.click();
  await expect(ownerPage.locator('#notifications-mark-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(markAll).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(markAll).toBeEnabled();
  await expect(ownerPage.locator('.alert')).toHaveCount(0);
  await shot(ownerPage, '797-notifications-mark-all-error');
  await ownerPage.unroute(readAllUrl);
  // "Dziennik zmian" (task 23): who changed what, newest first — owner only.
  await ownerPage.goto('/pl/app/history');
  await expect(ownerPage.getByRole('heading', { name: 'Dziennik zmian' })).toBeVisible();
  await expect(ownerPage.getByText('Dodano usługę: Strzyżenie męskie').first()).toBeVisible();
  await expect(ownerPage.getByText(/Aleksander Owner · /).first()).toBeVisible();
  await shot(ownerPage, '79-owner-change-log');
  // Task 802 (owner's rule: errors where the action is): a refused "Pokaż starsze" is said under
  // that button at the bottom of the log, the entries shown stay. The log here is short, so the
  // first page is told there are older entries.
  const auditLog = (url: URL) => url.pathname.endsWith('/audit-log');
  await ownerPage.route(auditLog, async (route) => {
    if (new URL(route.request().url()).searchParams.has('before')) {
      await route.fulfill({
        status: 429,
        json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
      });
      return;
    }
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), next: 'e2e-older' } });
  });
  await ownerPage.reload();
  const older = ownerPage.getByRole('button', { name: 'Pokaż starsze' });
  await older.click();
  await expect(ownerPage.locator('#history-more-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(older).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(ownerPage.locator('.page .alert')).toHaveCount(0);
  await expect(ownerPage.getByText('Dodano usługę: Strzyżenie męskie').first()).toBeVisible();
  await older.scrollIntoViewIfNeeded();
  await shot(ownerPage, '802-history-more-error');
  await ownerPage.unroute(auditLog);
  // «Rezerwacje online» since 28.11.2026 (the booking link is its first card).
  await ownerPage.goto('/pl/app/online-booking');
  await expect(ownerPage.getByLabel('Link dla klientów')).toHaveValue(
    new RegExp(`/pl/b/${location.slug}$`),
  );
  // Owner 01.01.2027: the salon's languages are those of its specialists, with who speaks them.
  await openSettingsCard(ownerPage, 'Salon');
  await expect(ownerPage.getByTestId('salon-languages').getByRole('listitem')).toHaveText([
    'polski Kasia, Ola, Alex',
    'ukraiński Kasia',
    'angielski Alex',
  ]);
  // About the salon: shown on the booking page.
  await expect(ownerPage.getByLabel('O salonie')).toHaveValue(
    'Barbershop na Woli.\nKawa i parking dla klientów.',
  );
  await ownerPage.getByLabel('O salonie').fill('Barbershop na Woli. Zapraszamy!');
  await openSettingsCard(ownerPage, 'Powiadomienia dla klientów');
  const reminder = ownerPage.getByLabel('Godziny przed wizytą');
  await expect(reminder).toHaveValue('3');
  await ownerPage.getByRole('button', { name: 'Podgląd', exact: true }).first().click();
  await expect(ownerPage.getByRole('dialog')).toContainText('Potwierdzam wizytę');
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Zamknij' }).click();
  const early = ownerPage.getByLabel('Przypomnienie przed wizytą', { exact: true });
  await early.uncheck();
  await expect(ownerPage.getByLabel('Dni przed wizytą')).toBeHidden();
  await early.check();
  await ownerPage.getByLabel('Dni przed wizytą').selectOption('4');
  await reminder.selectOption('6');
  await shot(ownerPage, '21-owner-settings');
  // Task Q6: the changes wait for "Zapisz" in the bar "Niezapisane zmiany" while moving between cards.
  await expect(ownerPage.getByRole('region', { name: 'Niezapisane zmiany' })).toBeVisible();
  await shot(ownerPage, 'q6-settings-unsaved');
  // Task 829 (owner's rule: errors where the action is): a refused save is said under "Zapisz" in
  // the bar "Niezapisane zmiany", not in a box inside the card; the changes stay unsaved.
  const unsaved = ownerPage.getByRole('region', { name: 'Niezapisane zmiany' });
  const settingsSave = (url: URL) => new RegExp(`/locations/${location.id}$`).test(url.pathname);
  await ownerPage.route(settingsSave, (route) =>
    route.request().method() === 'PATCH'
      ? route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        })
      : route.fallback(),
  );
  await unsaved.getByRole('button', { name: 'Zapisz' }).click();
  await expect(unsaved.locator('#settings-save-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(ownerPage.locator('.settings-card .alert')).toHaveCount(0);
  await expect(reminder).toHaveValue('6');
  await shot(ownerPage, '829-settings-save-error');
  await ownerPage.unroute(settingsSave);
  // Task 80: questions when booking — mood and note on by default; the salon offers coffee and tea.
  await openSettingsCard(ownerPage, 'Pytania przy rezerwacji');
  const wishSettings = ownerPage.getByRole('region', { name: 'Pytania przy rezerwacji' });
  await expect(wishSettings.getByLabel(/Jak klient chce spędzić wizytę/)).toBeChecked();
  await expect(wishSettings.getByLabel(/Informacja dla specjalisty/)).toBeChecked();
  await wishSettings.getByLabel(/Coś do picia/).check();
  for (const drink of ['Kawa', 'Herbata']) {
    await wishSettings.getByRole('button', { name: 'Dodaj', exact: true }).click();
    await wishSettings.getByRole('textbox', { name: 'Nazwa', exact: true }).last().fill(drink);
  }
  await wishSettings.scrollIntoViewIfNeeded();
  await shot(ownerPage, '21w-owner-wishes-settings');
  // Short link for Instagram and the booking button for the salon's own site.
  await openSettingsCard(ownerPage, 'Instagram i Twoja strona');
  await expect(ownerPage.getByLabel('Krótki link')).toHaveValue(new RegExp(`/s/${location.slug}$`));
  await expect(ownerPage.getByLabel('Przycisk rezerwacji na Twoją stronę')).toHaveValue(
    new RegExp(`/embed\\.js" data-salon="${location.slug}" data-lang="pl"`),
  );
  await ownerPage.getByLabel('Krótki link').scrollIntoViewIfNeeded();
  await shot(ownerPage, '30-owner-share');
  // QR code of the short link: PNG and SVG downloads, printing only the QR card.
  const qrLink = new RegExp(`/s/${location.slug}\\?utm_source=qr$`);
  const qrCode = ownerPage.getByRole('img', { name: 'Kod QR rezerwacji' });
  await expect(qrCode).toBeVisible();
  await expect(qrCode.locator('svg title')).toHaveText(qrLink);
  const qrSide = await qrCode.evaluate((el) => {
    const box = el.querySelector('svg')?.getAttribute('viewBox')?.split(' ');
    return Number(box?.[2]);
  });
  // Version 1–40 is 21–177 modules plus the 4-module quiet zone on each side.
  expect((qrSide - 8 - 17) % 4).toBe(0);
  const [png] = await Promise.all([
    ownerPage.waitForEvent('download'),
    ownerPage.getByRole('button', { name: 'Pobierz PNG' }).click(),
  ]);
  expect(png.suggestedFilename()).toBe(`qr-${location.slug}.png`);
  const pngBytes = await readFile(await png.path());
  expect(pngBytes.subarray(1, 4).toString('latin1')).toBe('PNG');
  expect(pngBytes.readUInt32BE(16)).toBe(qrSide * 32); // width from the PNG header
  const [svgFile] = await Promise.all([
    ownerPage.waitForEvent('download'),
    ownerPage.getByRole('button', { name: 'Pobierz SVG' }).click(),
  ]);
  expect(svgFile.suggestedFilename()).toBe(`qr-${location.slug}.svg`);
  const svgText = await readFile(await svgFile.path(), 'utf8');
  expect(svgText).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  expect(svgText).toContain(`/s/${location.slug}?utm_source=qr</title>`);
  await ownerPage.evaluate(() => {
    const w = window as unknown as { printed: number };
    w.printed = 0;
    window.print = () => {
      w.printed++;
    };
  });
  await ownerPage.getByRole('button', { name: 'Drukuj' }).click();
  expect(await ownerPage.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(
    1,
  );
  await ownerPage.emulateMedia({ media: 'print' });
  await expect(qrCode).toBeVisible();
  await expect(ownerPage.locator('.qr-print').getByText('Zeskanuj i umów wizytę')).toBeVisible();
  await expect(ownerPage.getByLabel('Krótki link')).toBeHidden();
  await shot(ownerPage, '32-owner-qr-print');
  await ownerPage.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await ownerPage.emulateMedia({ media: 'screen' });
  await expect(ownerPage.locator('html')).not.toHaveClass(/print-qr/);
  await expect(ownerPage.getByLabel('Krótki link')).toBeVisible();
  // Launch task L1: the salon wrote both texts itself. Owner 01.01.2027: it can go back to the
  // base text, made from its details and rules, and write its own again.
  // Task 749 (owner's rule: errors where the action is): a base text that could not be fetched is
  // said in this card, with "Spróbuj ponownie".
  await ownerPage.route('**/legal-templates', (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } }),
  );
  await openSettingsCard(ownerPage, 'Regulamin i prywatność');
  const legalCard = ownerPage.getByRole('region', { name: 'Regulamin i prywatność' });
  const terms = legalCard.getByRole('textbox', { name: 'Regulamin rezerwacji', exact: true });
  await expect(terms).toHaveValue(/^# Regulamin rezerwacji/);
  await expect(legalCard.getByRole('alert')).toHaveText('Zbyt wiele prób. Odczekaj chwilę.');
  await shot(ownerPage, '749-legal-template-error');
  await ownerPage.unrouteAll({ behavior: 'wait' });
  await legalCard.getByRole('button', { name: 'Spróbuj ponownie' }).click();
  await expect(legalCard.getByRole('alert')).toHaveCount(0);
  const privacyCard = legalCard.getByRole('group', { name: 'Polityka prywatności', exact: true });
  ownerPage.once('dialog', (dialog) => void dialog.accept());
  await privacyCard.getByRole('button', { name: 'Przywróć tekst podstawowy' }).click();
  await expect(privacyCard.getByRole('textbox')).toHaveCount(0);
  await expect(
    legalCard.getByText('Do uzupełnienia: adres firmy, NIP, telefon salonu'),
  ).toBeVisible();
  await legalCard.getByLabel('Adres firmy').fill('ul. Józefa Bema 91, 01-233 Warszawa');
  await legalCard.getByLabel('NIP', { exact: true }).fill('123');
  await ownerPage.locator('form.page').getByRole('button', { name: 'Zapisz' }).click();
  await expect(legalCard.getByText('Wpisz 10 cyfr.')).toBeVisible();
  await expect(legalCard.getByLabel(/^NIP/)).toBeFocused();
  await legalCard.getByLabel(/^NIP/).fill('522-328-50-19');
  await openSettingsCard(ownerPage, 'Salon');
  await ownerPage.getByLabel('Telefon salonu', { exact: true }).fill('+48 600 100 100');
  await ownerPage.locator('form.page').getByRole('button', { name: 'Zapisz' }).click();
  await expect(ownerPage.getByText('Zapisano')).toBeVisible();
  await openSettingsCard(ownerPage, 'Regulamin i prywatność');
  await expect(privacyCard.getByText('✓ Tekst podstawowy')).toBeVisible();
  await privacyCard.getByText('Przeczytaj').click();
  await expect(
    privacyCard.getByText(/Administratorem danych jest GESTALT, ul\. Józefa Bema 91/),
  ).toBeVisible();
  await privacyCard.scrollIntoViewIfNeeded();
  await shot(ownerPage, '65-owner-legal-texts');
  await privacyCard.getByRole('button', { name: 'Zmień tekst' }).click();
  const privacy = privacyCard.getByRole('textbox');
  await expect(privacy).toHaveValue(
    /^# Polityka prywatności rezerwacji online — Gestalt Barbershop/,
  );
  await privacy.fill((await privacy.inputValue()) + '\nDodatek salonu.');
  // The place on the catalogue map, pasted as Google Maps copies it.
  await openSettingsCard(ownerPage, 'Rezerwacje online');
  const place = ownerPage.getByLabel('Miejsce na mapie katalogu');
  await expect(place).toHaveValue('52.2325, 20.9563');
  await place.fill('ul. Bema 91');
  await ownerPage.locator('form.page').getByRole('button', { name: 'Zapisz' }).click();
  // Task Q6: the error is at its field.
  await expect(place).toHaveAttribute('aria-invalid', 'true');
  await expect(ownerPage.getByText('Wpisz dwie liczby oddzielone przecinkiem')).toBeVisible();
  await place.fill(' 52.23251, 20.95634 ');
  // Task 680: a blank salon name and "0 days ahead" are said under their own fields; saving from
  // another card opens the card with the field, and the field gets the cursor.
  const settingsForm = ownerPage.locator('form.page');
  const horizon = settingsForm.getByLabel('Najdalej: dni naprzód');
  const horizonDays = await horizon.inputValue();
  await horizon.fill('0');
  await openSettingsCard(ownerPage, 'Salon');
  // Found by the start of its label: the error under the field joins the label's text.
  const salonName = settingsForm.getByLabel(/^Nazwa salonu/);
  const salonNameValue = await salonName.inputValue();
  await salonName.fill('   ');
  await openSettingsCard(ownerPage, 'Pytania przy rezerwacji');
  await settingsForm.getByRole('button', { name: 'Zapisz' }).click();
  await expect(salonName).toHaveAttribute('aria-invalid', 'true');
  await expect(salonName).toBeFocused();
  await expect(settingsForm.locator('#settings-name-error')).toHaveText('Uzupełnij to pole.');
  await shot(ownerPage, '680-settings-name-error');
  await salonName.fill(salonNameValue);
  await expect(settingsForm.locator('#settings-name-error')).toHaveCount(0);
  await settingsForm.getByRole('button', { name: 'Zapisz' }).click();
  await expect(horizon).toHaveAttribute('aria-invalid', 'true');
  await expect(settingsForm.locator('#settings-bookingHorizonDays-error')).toHaveText(
    'Wpisz liczbę od 1 do 365.',
  );
  await shot(ownerPage, '680-settings-horizon-error');
  await horizon.fill(horizonDays);
  await ownerPage.locator('form.page').getByRole('button', { name: 'Zapisz' }).click();
  await expect(ownerPage.getByText('Zapisano')).toBeVisible();
  await expect(ownerPage.getByRole('region', { name: 'Niezapisane zmiany' })).toHaveCount(0);
  const savedLocation = await json<{
    languages: string[];
    description: string | null;
    privacyPolicy: string | null;
    latitude: number | null;
    longitude: number | null;
    reminderDaysBefore: number;
    reminderHoursBefore: number;
    askDrink: boolean;
    drinks: string[];
  }>(await request.get(base, { headers: owner }));
  expect([savedLocation.latitude, savedLocation.longitude]).toEqual([52.23251, 20.95634]);
  expect(savedLocation.reminderHoursBefore).toBe(6);
  expect(savedLocation.reminderDaysBefore).toBe(4);
  expect([savedLocation.askDrink, savedLocation.drinks]).toEqual([true, ['coffee', 'tea']]);
  // The salon's own old list is kept as it was.
  expect(savedLocation.languages).toEqual(['pl', 'uk', 'ru']);
  expect(savedLocation.description).toBe('Barbershop na Woli. Zapraszamy!');
  expect(savedLocation.privacyPolicy).toMatch(/^# Polityka prywatności rezerwacji online/);
  // Salon photos: two big pictures, shrunk before upload and saved at once; one removed.
  await openSettingsCard(ownerPage, 'Salon');
  await expect(ownerPage.getByText('0 z 10', { exact: true })).toBeVisible();
  await ownerPage
    .getByLabel('Dodaj zdjęcia')
    .setInputFiles([
      await testPhoto(ownerPage, 'wnetrze.png', 4000, 3000),
      await testPhoto(ownerPage, 'fotel.jpg', 3000, 4000),
    ]);
  await expect(ownerPage.getByText('2 z 10', { exact: true })).toBeVisible();
  expect(await naturalSize(ownerPage.getByRole('img', { name: 'Zdjęcie salonu 1' }))).toEqual([
    1600, 1200,
  ]);
  expect(await naturalSize(ownerPage.getByRole('img', { name: 'Zdjęcie salonu 2' }))).toEqual([
    1200, 1600,
  ]);
  await ownerPage.getByRole('img', { name: 'Zdjęcie salonu 1' }).scrollIntoViewIfNeeded();
  await shot(ownerPage, '34-owner-salon-photos');
  // Task 741 (owner's rule: errors where the action is): a refused upload is said under
  // "Dodaj zdjęcia", a refused removal under the photos with that photo framed — no line at the top.
  const photosCard = ownerPage
    .locator('section')
    .filter({ has: ownerPage.getByRole('heading', { name: 'Zdjęcia salonu' }) })
    .last();
  const refuse = (method: string) =>
    ownerPage.route('**/photos**', (route) =>
      route.request().method() === method
        ? route.fulfill({
            status: 429,
            json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
          })
        : route.fallback(),
    );
  await refuse('POST');
  await ownerPage
    .getByLabel('Dodaj zdjęcia')
    .setInputFiles([await testPhoto(ownerPage, 'lustro.png', 800, 600)]);
  await expect(photosCard.getByRole('alert')).toHaveText('Zbyt wiele prób. Odczekaj chwilę.');
  await expect(ownerPage.getByLabel('Dodaj zdjęcia')).toHaveAccessibleDescription(
    '! Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(ownerPage.getByText('2 z 10', { exact: true })).toBeVisible();
  await ownerPage.unrouteAll({ behavior: 'wait' });
  await refuse('DELETE');
  const removeFirst = ownerPage.getByRole('button', { name: 'Usuń zdjęcie 1' });
  await removeFirst.click();
  await expect(photosCard.getByRole('alert')).toHaveText(
    'Zdjęcie salonu 1: Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(removeFirst).toHaveAccessibleDescription(
    '! Zdjęcie salonu 1: Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(photosCard.locator('.alert')).toHaveCount(0);
  await expect(ownerPage.getByText('2 z 10', { exact: true })).toBeVisible();
  await shot(ownerPage, '741-salon-photo-remove-error');
  await ownerPage.unrouteAll({ behavior: 'wait' });
  await removeFirst.click();
  await expect(ownerPage.getByText('1 z 10', { exact: true })).toBeVisible();
  const salonPhotos = await json<{ url: string; contentType: string; sizeBytes: number }[]>(
    await request.get(`${base}/photos`, { headers: owner }),
  );
  expect(salonPhotos).toHaveLength(1);
  expect(salonPhotos[0]!.contentType).toBe('image/jpeg');
  expect(salonPhotos[0]!.sizeBytes).toBeLessThan(3 * 1024 * 1024);
  enableTestMarket('TR');
  // The photos stay after reloading the page.
  await ownerPage.reload();
  expect(await naturalSize(ownerPage.getByRole('img', { name: 'Zdjęcie salonu 1' }))).toEqual([
    1200, 1600,
  ]);

  // Launch task L5: the salon's currency. Polish złoty unless the salon picks another one; the
  // service list, the service form and the booking page then show prices in it.
  const currency = ownerPage.getByLabel('Waluta cen');
  await expect(currency).toHaveValue('PLN');
  const salonCountry = ownerPage.getByLabel('Kraj salonu');
  await expect(currency).toHaveAttribute('readonly', '');
  await expect(salonCountry.locator('option[value="TR"]')).toHaveText('Turcja · TRY');
  await salonCountry.selectOption('DE');
  await expect(currency).toHaveValue('EUR');
  // The prices and visits in złoty never become euro by themselves.
  await ownerPage.locator('form.page').getByRole('button', { name: 'Zapisz' }).click();
  await expect(ownerPage.locator('#salon-country-error')).toContainText('kwoty w PLN');
  placeSalon(location.id, 'DE', 'EUR', 'Europe/Warsaw');
  await ownerPage.reload();
  await expect(currency).toHaveValue('EUR');
  await currency.scrollIntoViewIfNeeded();
  await shot(ownerPage, '67-owner-currency');
  // Task 204: saving reloads the session; let it finish before loading another page.
  await ownerPage.waitForLoadState('networkidle');
  await ownerPage.goto('/pl/app/services');
  await expect(ownerPage.getByText(/^90,00\s€$/).first()).toBeVisible();
  await ownerPage
    .getByRole('button', { name: /Strzyżenie męskie/ })
    .first()
    .click();
  await expect(ownerPage.getByRole('dialog').getByLabel('Cena (€)')).toHaveValue('90.00');
  await shot(ownerPage, '67b-owner-service-price-euro');
  const euroPage = await ownerPage.context().newPage();
  await euroPage.goto(`/pl/b/${location.slug}`);
  // Phone check 08.12: service prices on the booking page without ",00" on whole amounts.
  await expect(euroPage.locator('.c-price', { hasText: /^90\s€$/ }).first()).toBeVisible();
  await shot(euroPage, '67c-booking-prices-euro');
  await euroPage.close();
  // Back to złoty for the rest of the scenario.
  await ownerPage.waitForLoadState('networkidle');
  placeSalon(location.id, 'PL', 'PLN', 'Europe/Warsaw');
  await ownerPage.goto('/pl/app/settings?s=salon');
  await expect(salonCountry).toHaveValue('PL');
  await expect(currency).toHaveValue('PLN');

  clearTestMarkets();
  // The owner's calendar on a phone.
  const ownerPhone = await browser.newContext({ viewport: PHONE, locale: 'pl-PL', isMobile: true });
  const ownerMobile = await ownerPhone.newPage();
  await signIn(ownerMobile, OWNER);
  await ownerMobile.goto(`/pl/app/calendar?date=${visit!.date}`);
  await expect(ownerMobile.getByRole('button', { name: /Anna Kowalska/ })).toBeVisible();
  // Task Q6: on a phone the calendar header is one row — the short date never wraps over lines.
  await expect(ownerMobile.getByTestId('cal-date-short')).toBeVisible();
  // …and it fits whole, without "…" (the weekday is in the week strip right below).
  expect(
    await ownerMobile
      .locator('.cal-toolbar .date-title strong')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  expect((await ownerMobile.locator('.cal-toolbar').boundingBox())!.height).toBeLessThan(80);
  await shot(ownerMobile, '12-owner-calendar-phone');
  // Task Q6: on a phone «Dane salonu» is first a list of sections (icon, title, one line)…
  await ownerMobile.goto('/pl/app/settings');
  const settingsList = ownerMobile.locator('.settings-nav');
  await expect(settingsList.getByRole('button', { name: /^Regulamin i prywatność/ })).toBeVisible();
  await expect(ownerMobile.getByLabel('Link dla klientów')).toBeHidden();
  await shot(ownerMobile, 'q6-settings-list-phone');
  // …and a section opens alone, with "‹ Dane salonu" back to the list.
  await settingsList.getByRole('button', { name: /^Salon/ }).click();
  await expect(ownerMobile.getByLabel('Waluta cen')).toBeVisible();
  await expect(settingsList).toBeHidden();
  // Task 655: no second big title above the section — "‹ Dane salonu" is at the top.
  expect((await ownerMobile.locator('.settings-head--section').boundingBox())!.height).toBeLessThan(
    2,
  );
  expect(
    (await ownerMobile.getByRole('button', { name: '‹ Dane salonu' }).boundingBox())!.y,
  ).toBeLessThan(120);
  await shot(ownerMobile, 'q6-settings-card-phone');
  await ownerMobile.getByRole('button', { name: '‹ Dane salonu' }).click();
  await expect(settingsList).toBeVisible();

  // The cabinet can be installed as an app: manifest in the page's language, service worker.
  const manifestHref = await ownerMobile.locator('link[rel="manifest"]').getAttribute('href');
  expect(manifestHref).toBe('/manifests/salon-pl.webmanifest');
  const manifest = await (await ownerMobile.request.get(manifestHref!)).json();
  expect(manifest).toMatchObject({ id: '/app', start_url: '/pl/app', display: 'standalone' });
  expect((await ownerMobile.request.get('/sw.js')).ok()).toBe(true);
  await ownerMobile.goto('/pl/app/more');
  await expect(
    ownerMobile.getByRole('main').getByRole('button', { name: 'Zainstaluj aplikację' }),
  ).toBeVisible();
  await shot(ownerMobile, '12b-owner-install-app');

  // ── The calendar on Kasia's phone: the visit, but not the client's phone ──
  const staffPhone = await browser.newContext({ viewport: PHONE, locale: 'pl-PL', isMobile: true });
  const kasiaPage = await staffPhone.newPage();
  await signIn(kasiaPage, KASIA);
  await kasiaPage.goto(`/pl/app/calendar?date=${visit!.date}`);
  const own = kasiaPage.getByRole('button', { name: /Anna Kowalska/ });
  await expect(own).toBeVisible();
  // Ola's visit at 20:00 is in the calendar too, only to look at.
  await expect(kasiaPage.getByRole('button', { name: /Jan Kowalski/ })).toBeVisible();
  await shot(kasiaPage, '13-staff-calendar-phone');
  await own.click();
  const staffDialog = kasiaPage.getByRole('dialog');
  await expect(staffDialog).toContainText('Anna Kowalska');
  await expect(staffDialog).toContainText('Kontakt widoczny tylko z uprawnieniem');
  await expect(staffDialog).not.toContainText('600100200');
  await shot(kasiaPage, '14-staff-appointment-phone');
  await kasiaPage.keyboard.press('Escape');

  // Staff: no client list; notifications and their own schedule.
  await expect(kasiaPage.locator('.bottom-nav')).not.toContainText('Klienci');
  await kasiaPage.goto('/pl/app/notifications');
  await expect(kasiaPage.getByText('Nowa rezerwacja online').first()).toBeVisible();
  await shot(kasiaPage, '22-staff-notifications-phone');
  await kasiaPage.goto('/pl/app/schedule');
  await expect(kasiaPage.getByText('08:00–21:00').first()).toBeVisible();
  await shot(kasiaPage, '23-staff-schedule-phone');

  // ── "Remember me": a second client books; the visit is already in "My visits" ──
  // An address of her own: her bookings do not use up the holds of the other browsers (5 per address).
  const olaPhone = await browser.newContext({
    viewport: PHONE,
    locale: 'pl-PL',
    isMobile: true,
    extraHTTPHeaders: freshAddress(),
  });
  const ola = await olaPhone.newPage();
  await ola.goto(`/pl/b/${location.slug}`);
  // The salon's photo in "O salonie ▸" (task Q5); a tap opens it full size, Escape closes it.
  await ola.getByTestId('salon-more').locator(':scope > summary').click();
  const salonThumb = ola.getByRole('button', { name: 'Zdjęcie salonu 1' });
  await expect(salonThumb).toBeVisible();
  await expect(ola.getByRole('button', { name: /^Zdjęcie salonu \d+$/ })).toHaveCount(1);
  await shot(ola, '35-client-salon-photos');
  await salonThumb.click();
  const lightbox = ola.getByRole('dialog', { name: 'Zdjęcia salonu' });
  const bigPhoto = lightbox.getByRole('img', { name: 'Zdjęcie 1 z 1' });
  expect(await naturalSize(bigPhoto)).toEqual([1200, 1600]);
  await expect(lightbox.getByRole('button', { name: 'Następne zdjęcie' })).toHaveCount(0);
  await shot(ola, '36-client-salon-photo-open');
  await ola.keyboard.press('Escape');
  await expect(lightbox).toHaveCount(0);
  await expect(salonThumb).toBeFocused();
  await ola.getByRole('button', { name: /Strzyżenie męskie/ }).click();
  // Specialists with their photos; without a photo — initials.
  await expect(ola.getByRole('button', { name: /^Ola/ }).locator('img')).toBeVisible();
  expect(await naturalSize(ola.getByRole('button', { name: /^Ola/ }).locator('img'))).toEqual([
    600, 800,
  ]);
  await expect(ola.getByRole('button', { name: /^Kasia/ }).locator('img')).toHaveCount(0);
  await expect(ola.getByRole('button', { name: /^Kasia/ }).locator('.avatar')).toHaveText('K');
  await shot(ola, '37-client-staff-photos');
  await ola.getByRole('button', { name: /Kasia/ }).click();
  await ola.locator('.times button').last().click();
  await expect(ola.getByText(/Termin czeka na Ciebie/)).toBeVisible();
  await ola.getByLabel('Imię i nazwisko').fill('Ola Wiśniewska');
  // Task Q5: a mistake is shown at its own field (red frame, "!", a short line), not on top.
  await ola.getByLabel('Telefon').fill('600 3');
  await ola.getByLabel('E-mail').fill(CLIENT2);
  await ola.getByLabel(/Akceptuję regulamin rezerwacji/).check();
  await ola.getByRole('button', { name: 'Wyślij kod' }).click();
  await expect(ola.getByLabel('Telefon')).toHaveAttribute('aria-invalid', 'true');
  await expect(ola.getByText('Sprawdź numer telefonu.')).toBeVisible();
  await expect(ola.locator('.alert', { hasText: 'Sprawdź' })).toHaveCount(0);
  await shot(ola, 'q5-client-field-error');
  await ola.getByLabel('Telefon').fill('600 300 400');
  await expect(ola.getByText('Sprawdź numer telefonu.')).toHaveCount(0);
  await ola.getByLabel(/Zapamiętaj mnie/).check();
  await shot(ola, '24-client-remember-me');
  // Task 771 (owner's rule: errors where the action is): a refusal that is not about one field is
  // said under "Wyślij kod", not as a box above the form; what was typed stays.
  const tooMany = (route: Route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } });
  await ola.route('**/v1/public/holds/*/code', tooMany);
  await ola.getByRole('button', { name: 'Wyślij kod' }).click();
  await expect(ola.locator('#details-action-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(ola.getByRole('button', { name: 'Wyślij kod' })).toHaveAccessibleDescription(
    /Zbyt wiele prób\. Odczekaj chwilę\.$/,
  );
  await expect(ola.locator('.alert')).toHaveCount(0);
  await expect(ola.getByLabel('Imię i nazwisko')).toHaveValue('Ola Wiśniewska');
  await shot(ola, '771-booking-send-code-error');
  await ola.unrouteAll({ behavior: 'wait' });
  await ola.getByRole('button', { name: 'Wyślij kod' }).click();
  const olaMail = await waitForEmail(CLIENT2, /Kod potwierdzenia/);
  const olaCode = /\b(\d{6})\b/.exec(olaMail.text)![1]!;
  // Task 702: fewer than 6 digits — said under the code, the cursor goes there.
  await ola.getByLabel('Kod z e-maila').fill('123');
  await ola.getByRole('button', { name: 'Potwierdź wizytę' }).click();
  await expect(ola.locator('#code-error')).toHaveText('Wpisz wszystkie 6 cyfr kodu.');
  await expect(ola.getByLabel('Kod z e-maila')).toBeFocused();
  await shot(ola, '702-booking-code-incomplete');
  // Task Q5: a wrong code is marked at the code.
  await ola.getByLabel('Kod z e-maila').fill(olaCode === '000000' ? '111111' : '000000');
  await ola.getByRole('button', { name: 'Potwierdź wizytę' }).click();
  await expect(ola.getByLabel('Kod z e-maila')).toHaveAttribute('aria-invalid', 'true');
  await expect(ola.getByText('Nieprawidłowy kod.')).toBeVisible();
  await shot(ola, 'q5-client-code-error');
  await ola.getByLabel('Kod z e-maila').fill(olaCode);
  // Task 771: a refused "Potwierdź wizytę" (not about the code) is said under that button.
  await ola.route('**/v1/public/holds/*/confirm', tooMany);
  await ola.getByRole('button', { name: 'Potwierdź wizytę' }).click();
  await expect(ola.locator('#confirm-action-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(ola.locator('.alert')).toHaveCount(0);
  await expect(ola.getByLabel('Kod z e-maila')).toHaveValue(olaCode);
  await shot(ola, '771-booking-confirm-error');
  await ola.unrouteAll({ behavior: 'wait' });
  await ola.getByRole('button', { name: 'Potwierdź wizytę' }).click();
  await expect(ola.getByText('Wizyta jest już w aplikacji')).toBeVisible();
  await shot(ola, '25-client-done-app');
  // No sign-in code needed: the booking code already confirmed the email.
  await ola.getByRole('link', { name: 'Zainstaluj aplikację' }).click();
  await expect(ola).toHaveURL(/\/pl\/c$/);
  await expect(ola.getByText(`Zalogowano jako ${CLIENT2}`)).toBeVisible();
  await expect(ola.getByRole('link', { name: /Strzyżenie męskie/ })).toHaveCount(1);
  await expect(ola.getByRole('button', { name: 'Zainstaluj aplikację' })).toBeVisible();
  await shot(ola, '26-client-visits-after-booking');
  // Next time the details are filled in; "not me" clears them.
  await ola.goto(`/pl/b/${location.slug}`);
  await ola.getByRole('button', { name: /Strzyżenie męskie/ }).click();
  await ola.getByRole('button', { name: /Kasia/ }).click();
  await ola.locator('.times button').last().click();
  await expect(ola.getByLabel('Imię i nazwisko')).toHaveValue('Ola Wiśniewska');
  await expect(ola.getByLabel('E-mail')).toHaveValue(CLIENT2);
  await expect(ola.getByLabel('Telefon')).toHaveValue('+48600300400');
  await expect(ola.getByLabel(/Zapamiętaj mnie/)).toBeChecked();
  // Task 180d: signed in since the booking — the form says so.
  await expect(ola.getByTestId('signed-in-as')).toContainText(CLIENT2);
  await shot(ola, '27-client-details-remembered');
  // Task 180e: signed in - no code, the visit is booked straight away (the email is the session's).
  await expect(ola.getByTestId('signed-in-as')).toContainText('Kod nie jest potrzebny');
  await expect(ola.getByLabel('E-mail')).not.toBeEditable();
  await expect(ola.getByRole('button', { name: 'Wyślij kod' })).toHaveCount(0);
  await ola.getByLabel(/Akceptuję regulamin rezerwacji/).check();
  await shot(ola, '180e-booking-signed-in-no-code');
  await ola.getByRole('button', { name: 'Potwierdź wizytę' }).click();
  await expect(ola.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
  // QA 30.11 (B11): Ola has had her account since the first booking — not "new" again.
  await expect(ola.getByTestId('account-ready')).toContainText('Wszystkie moje wizyty');
  await expect(ola.getByTestId('account-ready')).not.toContainText('Masz teraz konto');
  await shot(ola, '180e-a-booking-signed-in-done');
  await ola.goto(`/pl/c`);
  await expect(ola.getByRole('link', { name: /Strzyżenie męskie/ })).toHaveCount(2);
  // "Not me" on the details step: signed out, the form is empty again.
  await ola.goto(`/pl/b/${location.slug}`);
  await ola.getByRole('button', { name: /Strzyżenie męskie/ }).click();
  await ola.getByRole('button', { name: /Kasia/ }).click();
  await ola.locator('.times button').last().click();
  await expect(ola.getByTestId('signed-in-as')).toContainText(CLIENT2);
  await ola.getByRole('button', { name: 'To nie ja — wyczyść dane' }).click();
  await expect(ola.getByLabel('Imię i nazwisko')).toHaveValue('');
  await expect(ola.getByLabel(/Zapamiętaj mnie/)).not.toBeChecked();
  await expect(ola.getByTestId('signed-in-as')).toHaveCount(0);

  // ── The code by SMS instead of email (no gateway: the API logs the SMS) ──
  const piotrPhone = await browser.newContext({ viewport: PHONE, locale: 'pl-PL', isMobile: true });
  const piotr = await piotrPhone.newPage();
  await piotr.goto(`/pl/b/${location.slug}`);
  await piotr.getByRole('button', { name: /Strzyżenie męskie/ }).click();
  await piotr.getByRole('button', { name: /Alex/ }).click();
  await piotr.locator('.times button').first().click();
  await expect(piotr.getByText(/Termin czeka na Ciebie/)).toBeVisible();
  await piotr.getByLabel('Imię i nazwisko').fill('Piotr Zieliński');
  await piotr.getByLabel('Telefon').fill('600 500 600');
  await piotr.getByLabel('E-mail').fill(CLIENT3);
  await piotr.getByLabel(/Akceptuję regulamin rezerwacji/).check();
  await expect(piotr.getByRole('button', { name: 'E-mail', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await piotr.getByRole('button', { name: 'SMS', exact: true }).click();
  await shot(piotr, '28-client-code-by-sms');
  await piotr.getByRole('button', { name: 'Wyślij kod' }).click();
  await expect(piotr.getByText('Wysłaliśmy SMS z 6 cyframi na +48600500600.')).toBeVisible();
  await piotr.getByLabel('Kod z SMS-a').fill(await waitForSmsCode('+48600500600'));
  await shot(piotr, '29-client-sms-code');
  await piotr.getByRole('button', { name: 'Potwierdź wizytę' }).click();
  await expect(piotr.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
  // Owner's rule 30.11.2026: one quiet line about the app (no loyalty program in this salon).
  await expect(piotr.getByTestId('done-app-nudge')).toHaveText(
    'Rezerwuj w aplikacji (historia rezerwacji, szybka ponowna rezerwacja i więcej)',
  );
  // Details of the visit still come by email; the code did not.
  await waitForEmail(CLIENT3, /Wizyta potwierdzona/);
  expect((await listTo(CLIENT3)).some((m) => /Kod potwierdzenia/.test(m.Subject))).toBe(false);

  // ── Short link and the booking button on the salon's own site ─────────
  // The short link opens booking in the visitor's language and keeps utm_… parameters.
  const short = await request.get(`/s/${location.slug}?utm_source=instagram`, {
    maxRedirects: 0,
    headers: { 'accept-language': 'uk-UA,uk;q=0.9,en;q=0.8' },
  });
  expect(short.status()).toBe(307);
  expect(short.headers()['location']).toMatch(
    new RegExp(`/uk/b/${location.slug}\\?utm_source=instagram$`),
  );
  const anyone = await request.get(`/s/${location.slug}`, {
    maxRedirects: 0,
    headers: { 'accept-language': 'ja-JP,ja;q=0.9' },
  });
  expect(anyone.headers()['location']).toMatch(new RegExp(`/pl/b/${location.slug}$`));
  // Only the booking page may be shown in another site's frame.
  expect(
    (await request.get(`/pl/b/${location.slug}`)).headers()['x-frame-options'],
  ).toBeUndefined();
  expect((await request.get('/pl/login')).headers()['x-frame-options']).toBe('DENY');

  // A salon website on another address with the code from the cabinet.
  const web = new URL(process.env.WEB_URL ?? 'http://localhost:3000');
  const salonSite = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(
      `<!doctype html><html lang="pl"><meta name="viewport" content="width=device-width"><body><h1>Gestalt — strona salonu</h1>` +
        `<a href="#" data-bp-book>Zarezerwuj online</a>` +
        `<script src="${web.origin}/embed.js" data-salon="${location.slug}" data-lang="pl" async></script>` +
        `</body></html>`,
    );
  });
  await new Promise<void>((done) => salonSite.listen(0, '127.0.0.1', done));
  try {
    const visitor = await (await browser.newContext({ viewport: PHONE, isMobile: true })).newPage();
    await visitor.goto(`http://127.0.0.1:${(salonSite.address() as AddressInfo).port}/`);
    await visitor.getByRole('button', { name: 'Umów wizytę' }).click();
    const widget = visitor.frameLocator('iframe[title="Umów wizytę"]');
    await expect(widget.getByRole('heading', { name: 'Gestalt Barbershop' })).toBeVisible();
    await expect(widget.getByRole('button', { name: /Strzyżenie męskie/ })).toBeVisible();
    await shot(visitor, '31-salon-site-booking-window');
    await visitor.getByRole('button', { name: 'Zamknij' }).click();
    await expect(visitor.getByRole('dialog')).toBeHidden();
    // The salon's own link opens the same window.
    await visitor.getByRole('link', { name: 'Zarezerwuj online' }).click();
    await expect(widget.getByRole('heading', { name: 'Gestalt Barbershop' })).toBeVisible();
    await visitor.keyboard.press('Escape');
    await expect(visitor.getByRole('dialog')).toBeHidden();
  } finally {
    salonSite.close();
  }

  // ── Business app for iPhone and Android (web preview of apps/mobile-business) ──
  // Sign-in with a code, no password; one salon → straight to the day calendar.
  const now = await json<{
    appointments: {
      date: string;
      status: string;
      customer: { name: string; phone: string | null } | null;
    }[];
  }>(
    await request.get(`${base}/calendar`, {
      headers: owner,
      params: { from: day(-1), to: day(21) },
    }),
  );
  const annaVisit = now.appointments.find(
    (a) => a.customer?.name === 'Anna Kowalska' && a.status === 'confirmed',
  )!;
  expect(annaVisit.customer?.phone, 'the owner sees the client phone').toBeTruthy();
  const salonToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(
    new Date(),
  );
  const daysAhead = Math.round((Date.parse(annaVisit.date) - Date.parse(salonToday)) / 86_400_000);

  const businessApp = await serveApp('mobile-business');
  try {
    const signInBusinessApp = async (email: string, name: string) => {
      const phone = await (
        await browser.newContext({ viewport: PHONE, locale: 'pl-PL', isMobile: true })
      ).newPage();
      await phone.goto(businessApp.url);
      await expect(phone.getByRole('heading', { name: 'Zaloguj się' })).toBeVisible();
      await phone.getByLabel('E-mail lub telefon').fill(email);
      await shot(phone, `${name}-sign-in`);
      await phone.getByRole('button', { name: 'Wyślij kod' }).click();
      await expect(
        phone.getByText(`Jeśli adres ${email} jest zarejestrowany, otrzymasz 6-cyfrowy kod.`),
      ).toBeVisible();
      const mail = await waitForEmail(email, /Kod logowania do aplikacji salonu/);
      await phone.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
      await shot(phone, `${name}-code`);
      await phone.getByRole('button', { name: 'Zaloguj się' }).click();
      // Today first, then forward to the day of Anna's visit.
      await expect(phone.getByTestId('calendar-header')).not.toContainText('Gestalt Barbershop');
      await expect(phone.getByRole('button', { name: /^Dziś · / })).toBeVisible();
      for (let i = 0; i < daysAhead; i++) {
        await stepCalendarDay(phone, 1);
      }
      await expect(phone.getByText('Anna Kowalska').first()).toBeVisible();
      return phone;
    };

    // Kasia (specialist): her visit, but not the client's phone number.
    const kasiaApp = await signInBusinessApp(KASIA, '32-business-app-staff');
    await expect(kasiaApp.getByText(annaVisit.customer!.phone!)).toHaveCount(0);
    await shot(kasiaApp, '32-business-app-staff-day');
    // The visit card: service and specialist, but no contacts without the permission.
    await kasiaApp.getByText('Anna Kowalska').first().click();
    await expect(kasiaApp.getByText('Kontakt widoczny tylko z uprawnieniem')).toBeVisible();
    await expect(kasiaApp.getByText(annaVisit.customer!.phone!)).toHaveCount(0);
    await shot(kasiaApp, '32a-business-app-staff-visit');
    // The client card from the visit: her own visits with Anna, still no contacts.
    await kasiaApp
      .getByRole('button', { name: 'Karta klienta: Anna Kowalska', exact: true })
      .click();
    await expect(kasiaApp.getByRole('heading', { name: 'Anna Kowalska' })).toBeVisible();
    await expect(kasiaApp.getByText('Najbliższe wizyty')).toBeVisible();
    await expect(kasiaApp.getByText(annaVisit.customer!.phone!)).toHaveCount(0);
    await expect(kasiaApp.getByRole('tab', { name: 'Klienci', exact: true })).toHaveCount(0);
    await shot(kasiaApp, '32c-business-app-staff-client');
    await kasiaApp.getByRole('button', { name: '‹ Wróć' }).click();
    await expect(
      kasiaApp.getByRole('button', { name: 'Karta klienta: Anna Kowalska', exact: true }),
    ).toBeVisible();
    await kasiaApp.getByRole('button', { name: '‹ Wróć' }).click();
    await expect(kasiaApp.getByTestId('calendar-date')).toBeVisible();
    await expect(kasiaApp.getByRole('tab', { name: 'Klienci', exact: true })).toHaveCount(0);
    // Her own schedule: weekly hours and time off, read only for a specialist.
    await openBusinessMenu(kasiaApp, 'Mój grafik');
    await expect(kasiaApp.getByRole('heading', { name: 'Mój grafik' })).toBeVisible();
    await expect(kasiaApp.getByText('poniedziałek', { exact: true })).toBeVisible();
    await expect(
      kasiaApp.getByText('Grafik zmienia właściciel lub menedżer salonu.'),
    ).toBeVisible();
    await expect(kasiaApp.getByRole('button', { name: 'Wolne lub urlop' })).toHaveCount(0);
    await shot(kasiaApp, '32b-business-app-staff-schedule');
    await kasiaApp.getByRole('button', { name: '‹ Wróć' }).click();
    await kasiaApp.getByRole('tab', { name: 'Kalendarz', exact: true }).click();
    await expect(kasiaApp.getByTestId('calendar-date')).toBeVisible();
    // "New visit" for a specialist: only herself, and no search in the salon's clients.
    await kasiaApp.getByRole('button', { name: 'Działania kalendarza' }).click();
    await kasiaApp.getByRole('button', { name: 'Nowa wizyta', exact: true }).click();
    await expect(kasiaApp.getByRole('heading', { name: 'Nowa wizyta' })).toBeVisible();
    await kasiaApp.getByRole('button', { name: /^Strzyżenie męskie ·/ }).click();
    await expect(kasiaApp.getByText('✓ Kasia')).toBeVisible();
    await expect(kasiaApp.getByRole('button', { name: 'Ola', exact: true })).toHaveCount(0);
    await expect(kasiaApp.getByLabel('Klient: imię lub telefon')).toHaveCount(0);
    await expect(kasiaApp.getByLabel('Imię i nazwisko')).toBeVisible();
    await kasiaApp.getByRole('button', { name: '‹ Wróć' }).click();
    await expect(kasiaApp.getByTestId('calendar-date')).toBeVisible();
    // The refresh token is kept: opening the app again needs no new code.
    await kasiaApp.reload();
    await expect(kasiaApp.getByRole('button', { name: /^Dziś · / })).toBeVisible();
    await openBusinessMenu(kasiaApp, 'Wyloguj się');
    await expect(kasiaApp.getByRole('heading', { name: 'Zaloguj się' })).toBeVisible();

    // The owner sees the whole salon, with the client's phone.
    const ownerApp = await signInBusinessApp(OWNER, '33-business-app-owner');
    await expect(ownerApp.getByText(annaVisit.customer!.phone!)).toHaveCount(0);
    await shot(ownerApp, '33-business-app-owner-day');
    // The owner's visit card: call / SMS the client; "came" waits until the visit starts — an
    // upcoming visit can only be moved or cancelled.
    await ownerApp.getByText('Anna Kowalska').first().click();
    await expect(
      ownerApp.getByRole('button', { name: `Zadzwoń ${annaVisit.customer!.phone!}` }),
    ).toBeVisible();
    await expect(ownerApp.getByText('Strzyżenie męskie', { exact: true })).toBeVisible();
    await expect(ownerApp.getByRole('button', { name: 'Klient jest', exact: true })).toHaveCount(0);
    await expect(ownerApp.getByRole('button', { name: 'Nie przyszedł', exact: true })).toHaveCount(
      0,
    );
    await expect(ownerApp.getByRole('button', { name: settleName() })).toHaveCount(0);
    await expect(ownerApp.getByRole('button', { name: 'Przenieś', exact: true })).toBeVisible();
    await expect(
      ownerApp.getByRole('button', { name: 'Odwołaj wizytę', exact: true }),
    ).toBeVisible();
    // Task 80e: Anna's wishes from the booking, as in the cabinet.
    await expect(ownerApp.getByText('Życzenie:', { exact: true })).toBeVisible();
    await expect(ownerApp.getByText('🤫 Woli ciszę')).toBeVisible();
    await expect(ownerApp.getByText('Wrażliwa skóra głowy', { exact: true })).toBeVisible();
    await shot(ownerApp, '33a-business-app-owner-visit');
    await ownerApp.getByRole('button', { name: '‹ Wróć' }).click();
    await expect(ownerApp.getByTestId('calendar-date')).toBeVisible();
    // Clients: search, the card with contacts, the note and tags saved from the phone.
    await ownerApp.getByRole('tab', { name: 'Klienci', exact: true }).click();
    await expect(ownerApp.getByRole('heading', { name: 'Klienci' })).toBeVisible();
    await ownerApp.getByLabel('Szukaj: imię, telefon, e-mail lub tag').fill('Kowalska');
    const annaRow = ownerApp.getByRole('button', {
      name: 'Karta klienta: Anna Kowalska',
      exact: true,
    });
    await expect(annaRow).toBeVisible();
    await shot(ownerApp, '33b-business-app-owner-clients');
    // Task 140: "who hasn't been for a while" — Anna has a visit booked, so she is not listed.
    await ownerApp.getByRole('button', { name: /^Filtry \(/ }).click();
    await ownerApp.getByRole('radio', { name: '30 dni' }).click();
    await expect(ownerApp.getByText(/Ofertę wysyłaj tylko osobom ze zgodą/)).toBeVisible();
    await ownerApp.getByRole('button', { name: /^Pokaż wyniki/ }).click();
    await expect(annaRow).toHaveCount(0);
    await shot(ownerApp, '33h-business-app-inactive-clients');
    await ownerApp.getByRole('button', { name: /^Filtry \(/ }).click();
    await ownerApp.getByRole('radio', { name: 'Wszyscy' }).click();
    await ownerApp.getByRole('button', { name: /^Pokaż wyniki/ }).click();
    await expect(annaRow).toBeVisible();
    await annaRow.click();
    await expect(ownerApp.getByRole('heading', { name: 'Anna Kowalska' })).toBeVisible();
    await expect(
      ownerApp.getByRole('button', { name: `Zadzwoń ${annaVisit.customer!.phone!}` }),
    ).toBeVisible();
    await expect(ownerApp.getByText('Historia wizyt')).toBeVisible();
    await ownerApp.getByRole('button', { name: 'Zmień notatkę i tagi' }).click();
    await ownerApp.getByLabel('Notatka', { exact: true }).fill('Lubi krótko po bokach.');
    await ownerApp.getByLabel('Tagi', { exact: true }).fill('stała klientka, broda');
    await ownerApp.getByRole('button', { name: 'Zapisz' }).click();
    await expect(ownerApp.getByText('Zapisano.')).toBeVisible();
    await expect(ownerApp.getByText('Lubi krótko po bokach.')).toBeVisible();
    await expect(ownerApp.getByText('stała klientka', { exact: true })).toBeVisible();
    await shot(ownerApp, '33c-business-app-owner-client');
    await ownerApp.getByRole('button', { name: '‹ Wróć' }).click();
    await expect(annaRow).toBeVisible();
    await ownerApp.getByRole('tab', { name: 'Kalendarz', exact: true }).click();
    await expect(ownerApp.getByTestId('calendar-date')).toBeVisible();
    // Blocked time (task 18c): a month later, when nothing is booked, the whole salon 12:00–12:30.
    for (let i = 0; i < 30; i++) {
      await stepCalendarDay(ownerApp, 1);
    }
    await expect(ownerApp.getByText('Brak wizyt tego dnia.')).toBeVisible();
    await ownerApp.getByRole('button', { name: 'Działania kalendarza' }).click();
    await ownerApp.getByRole('button', { name: 'Zablokuj czas', exact: true }).click();
    await expect(ownerApp.getByRole('heading', { name: 'Zablokuj czas' })).toBeVisible();
    await ownerApp.getByRole('button', { name: 'Cały salon' }).click();
    await ownerApp.getByRole('button', { name: 'Do: 15 minut wcześniej' }).click();
    await ownerApp.getByRole('button', { name: 'Do: 15 minut wcześniej' }).click();
    await expect(ownerApp.getByLabel('Do 12:30')).toBeVisible();
    await ownerApp.getByLabel('Powód (np. przerwa)').fill('Szkolenie zespołu');
    await shot(ownerApp, '33d-business-app-block-time');
    await ownerApp.getByRole('button', { name: 'Zablokuj', exact: true }).click();
    await expect(
      ownerApp.getByText('Czas zablokowany — klienci nie zapiszą się w tych godzinach.'),
    ).toBeVisible();
    const blockedTime = ownerApp.getByRole('button', {
      name: /Zablokowany czas .*Szkolenie zespołu.*12:00–12:30$/,
    });
    await expect(blockedTime.first()).toContainText('Zablokowane');
    await shot(ownerApp, '33e-business-app-blocked-day');
    await blockedTime.first().click();
    await ownerApp.getByTestId('block-details').click();
    await expect(ownerApp.getByRole('button', { name: 'Cały salon', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await ownerApp.getByRole('button', { name: 'Usuń', exact: true }).click();
    await ownerApp.getByRole('button', { name: 'Tak, usuń' }).click();
    await expect(ownerApp.getByText('Czas odblokowany.')).toBeVisible();
    await expect(blockedTime).toHaveCount(0);
    // The bell (task 18d): Anna's online booking, opening it shows the visit card.
    await ownerApp.getByRole('button', { name: /^Powiadomienia/ }).click();
    await expect(ownerApp.getByRole('heading', { name: 'Powiadomienia' })).toBeVisible();
    const annaNotice = ownerApp
      .getByRole('button', { name: /Nowa wizyta online, .+, \d\d:\d\d, Anna Kowalska/ })
      .first();
    await expect(annaNotice).toBeVisible();
    await shot(ownerApp, '33f-business-app-notifications');
    await annaNotice.click();
    await expect(ownerApp.getByText('Strzyżenie męskie', { exact: true })).toBeVisible();
    await expect(
      ownerApp.getByRole('button', { name: 'Karta klienta: Anna Kowalska', exact: true }),
    ).toBeVisible();
    await ownerApp.getByRole('button', { name: '‹ Wróć' }).click();
    await expect(ownerApp.getByRole('heading', { name: 'Powiadomienia' })).toBeVisible();
    await ownerApp.getByRole('button', { name: '‹ Wróć' }).click();
    await expect(ownerApp.getByTestId('calendar-date')).toBeVisible();
    // Back to today for the new visit (task 17).
    await openMonth(ownerApp);
    await ownerApp
      .getByTestId('calendar-sheet')
      .getByRole('button', { name: 'Dziś', exact: true })
      .click();
    await expect(ownerApp.getByTestId('calendar-date')).toHaveAccessibleName(/^Dziś · /);
    // The owner books a client who phoned: service → specialist → day and free time → client.
    await ownerApp.getByRole('button', { name: 'Działania kalendarza' }).click();
    await ownerApp.getByRole('button', { name: 'Nowa wizyta', exact: true }).click();
    await expect(ownerApp.getByRole('heading', { name: 'Nowa wizyta' })).toBeVisible();
    await shot(ownerApp, '74-business-app-new-visit-services');
    await ownerApp.getByRole('button', { name: /^Strzyżenie męskie ·/ }).click();
    await ownerApp.getByRole('button', { name: 'Alex', exact: true }).click();
    for (let i = 0; i < 10; i++) {
      await ownerApp.getByRole('button', { name: 'Następny dzień' }).click();
    }
    await ownerApp.getByRole('button', { name: '20:00', exact: true }).click();
    await ownerApp.getByLabel('Klient: imię lub telefon').fill('Marek Nowicki');
    await ownerApp.getByRole('button', { name: '+ Nowy klient', exact: true }).click();
    await expect(ownerApp.getByLabel('Imię i nazwisko')).toHaveValue('Marek Nowicki');
    await ownerApp.getByLabel('Telefon', { exact: true }).fill('601 202 303');
    await shot(ownerApp, '74a-business-app-new-visit-form');
    await ownerApp.getByRole('button', { name: 'Zapisz wizytę' }).click();
    // Saved: the new visit's card, booked by the salon, with the number in the salon's code.
    await expect(ownerApp.getByRole('heading', { name: '20:00–20:45' })).toBeVisible();
    await expect(ownerApp.getByText('Marek Nowicki')).toBeVisible();
    await expect(ownerApp.getByText('Dodana przez salon')).toBeVisible();
    await expect(ownerApp.getByRole('button', { name: 'Zadzwoń +48601202303' })).toBeVisible();
    await shot(ownerApp, '74b-business-app-new-visit-saved');
    await ownerApp.getByRole('button', { name: '‹ Wróć' }).click();
    await expect(ownerApp.getByText('Marek Nowicki')).toBeVisible();
    // Move (with "Tak / Nie") and cancel (with a reason) in the visit card.
    await ownerApp.getByText('Marek Nowicki').click();
    await ownerApp.getByRole('button', { name: 'Przenieś' }).click();
    await ownerApp.getByRole('button', { name: '19:00', exact: true }).click();
    await expect(ownerApp.getByText(/^Przenieść na .* 19:00\?$/)).toBeVisible();
    await shot(ownerApp, '75-business-app-move-visit');
    await ownerApp.getByRole('button', { name: 'Tak', exact: true }).click();
    await expect(ownerApp.getByRole('heading', { name: '19:00–19:45' })).toBeVisible();
    await expect(ownerApp.getByText(/^Wizyta przeniesiona/)).toBeVisible();
    await ownerApp.getByRole('button', { name: 'Odwołaj wizytę' }).click();
    await ownerApp.getByLabel('Powód (klient go zobaczy)').fill('Klient prosił o odwołanie');
    await ownerApp.getByRole('button', { name: 'Odwołaj wizytę' }).click();
    await ownerApp.getByRole('button', { name: 'Tak, odwołaj' }).click();
    await expect(ownerApp.getByText('Odwołana', { exact: true })).toBeVisible();
    await expect(ownerApp.getByText('Klient prosił o odwołanie')).toBeVisible();
    await expect(ownerApp.getByRole('button', { name: 'Przenieś' })).toHaveCount(0);
    await shot(ownerApp, '75a-business-app-cancelled-visit');
    await ownerApp.getByRole('button', { name: '‹ Wróć' }).click();
    await expect(ownerApp.getByText('Marek Nowicki')).toHaveCount(0);
  } finally {
    businessApp.server.close();
  }

  // ── Client app for iPhone and Android (web preview of apps/mobile-client) ──
  // The same "My visits" as on the web: the email the client books with → code, no password.
  const clientApp = await serveApp('mobile-client');
  try {
    const phone = await (
      await browser.newContext({ viewport: PHONE, locale: 'pl-PL', isMobile: true })
    ).newPage();
    await phone.goto(clientApp.url);
    // Four tabs (QY): signing in starts from the guest card on "Wizyty".
    await openVisitsSignIn(phone);
    await expect(phone.getByRole('heading', { name: 'Zaloguj się kodem z e-maila' })).toBeVisible();
    await phone.getByLabel('E-mail', { exact: true }).fill(CLIENT);
    await shot(phone, '58-client-app-sign-in');
    const visitCode = /Kod logowania do Twoich wizyt/;
    const codesBefore = (await listTo(CLIENT)).filter((m) => visitCode.test(m.Subject)).length;
    await phone.getByRole('button', { name: 'Wyślij kod' }).click();
    await expect(
      phone.getByText(`Wysłaliśmy 6-cyfrowy kod na ${CLIENT}.`, { exact: false }),
    ).toBeVisible();
    // Wait for the new code, not the one the web sign-in above used.
    await expect
      .poll(async () => (await listTo(CLIENT)).filter((m) => visitCode.test(m.Subject)).length)
      .toBeGreaterThan(codesBefore);
    const appCodeMail = await waitForEmail(CLIENT, visitCode);
    await phone.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(appCodeMail.text)![1]!);
    await shot(phone, '58a-client-app-code');
    await phone.getByRole('button', { name: 'Zaloguj się' }).click();
    // Upcoming visits in every salon: the booked haircut at Gestalt with Kasia.
    const visitsPanel = phone.getByRole('tabpanel', { name: 'Wizyty', exact: true });
    await expect(
      visitsPanel.getByRole('tab', { name: 'Nadchodzące', selected: true }),
    ).toBeVisible();
    await expect(visitsPanel.getByText(`Zalogowano jako ${CLIENT}`)).toHaveCount(0);
    await expect(visitsPanel.getByText('Strzyżenie męskie').first()).toBeVisible();
    await expect(visitsPanel.getByText('Gestalt Barbershop').first()).toBeVisible();
    await expect(visitsPanel.getByText('Kasia · Gestalt Barbershop').first()).toBeVisible();
    await expect(visitsPanel.getByText('Potwierdzona')).toHaveCount(0);
    await shot(phone, '58b-client-app-visits');
    // Task 97: "Download my data" (GDPR) in the app too — the web preview downloads the JSON file.
    await phone.getByRole('tab', { name: 'Profil', exact: true }).click();
    await phone.getByRole('button', { name: 'Dane i zgody', exact: true }).click();
    const appDataButton = phone.getByRole('button', { name: 'Pobierz moje dane' });
    await appDataButton.scrollIntoViewIfNeeded();
    await expect(phone.getByText(/Plik z danymi, które salony przechowują o Tobie/)).toBeVisible();
    const [appDownload] = await Promise.all([
      phone.waitForEvent('download'),
      appDataButton.click(),
    ]);
    expect(appDownload.suggestedFilename()).toMatch(/^my-data-\d{4}-\d{2}-\d{2}\.json$/);
    const appData = JSON.parse(await readFile((await appDownload.path())!, 'utf8')) as {
      person: { email: string };
      salons: { visits: { service: string }[] }[];
    };
    expect(appData.person.email).toBe(CLIENT);
    expect(appData.salons.flatMap((x) => x.visits.map((v) => v.service))).toContain(
      'Strzyżenie męskie',
    );
    await shot(phone, '58c-client-app-download-data');
    await openClientTab(phone, 'visits');
    await phone.getByRole('heading', { name: 'Moje wizyty' }).scrollIntoViewIfNeeded();
    // The visit card: details, cancel (asks first), call the salon, book the same again.
    await phone
      .getByRole('button', { name: /Strzyżenie męskie, Gestalt Barbershop/ })
      .first()
      .click();
    await expect(phone.getByText(/^Strzyżenie męskie · Kasia · \d+ min$/)).toBeVisible();
    await expect(phone.getByText(/^Zmiana lub odwołanie do /)).toBeVisible();
    // The visit is still ahead: booking again waits in the list and on past visits.
    await expect(phone.getByRole('button', { name: 'Umów ponownie' })).toHaveCount(0);
    await shot(phone, '59-client-app-visit');
    // Task 411: "Udostępnij wizytę" in the app (the browser's share menu in the web preview).
    await phone.evaluate(() => {
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: async (data: ShareData) => {
          (window as unknown as { shared?: ShareData }).shared = data;
        },
      });
    });
    await phone.getByRole('button', { name: 'Udostępnij wizytę' }).click();
    await expect
      .poll(() => phone.evaluate(() => (window as unknown as { shared?: ShareData }).shared))
      .toMatchObject({
        text: expect.stringMatching(
          /^Moja wizyta: Strzyżenie męskie u Kasia — .+, godz\. \d{2}:\d{2}\. Gestalt Barbershop, ul\. Józefa Bema 91, Warszawa\. Dojazd:$/,
        ),
        url:
          'https://www.google.com/maps/dir/?api=1&destination=' +
          encodeURIComponent('Gestalt Barbershop, ul. Józefa Bema 91, 01-233 Warszawa'),
      });
    // "Add to calendar" (task 22): the app gets a link to the visit's .ics file and opens it.
    const [calendarLink] = await Promise.all([
      phone.waitForResponse((r) => r.url().endsWith('/calendar-link')),
      phone.getByRole('button', { name: 'Do kalendarza', exact: true }).click(),
    ]);
    const { url: icsUrl } = (await calendarLink.json()) as { url: string };
    const appIcs = await phone.request.get(icsUrl);
    expect(appIcs.headers()['content-type']).toContain('text/calendar');
    expect(await appIcs.text()).toContain('SUMMARY:Strzyżenie męskie');
    for (const extra of phone.context().pages()) if (extra !== phone) await extra.close();
    // Change time: the same specialist's free days and times, then a question before moving.
    await phone.getByRole('button', { name: 'Zmień termin' }).click();
    await expect(phone.getByRole('heading', { name: 'Wybierz nowy termin' })).toBeVisible();
    await expect(phone.getByText('Wolne godziny u: Kasia.', { exact: false })).toBeVisible();
    const freeTime = phone.getByRole('button', { name: /^\d{2}:\d{2}$/ }).first();
    await expect(freeTime).toBeVisible();
    await shot(phone, '59c-client-app-move');
    const newTime = (await freeTime.textContent())!.trim();
    await freeTime.click();
    const moveAsk = phone.getByRole('alertdialog');
    await expect(moveAsk).toContainText(`Przenieść wizytę na`);
    await expect(moveAsk).toContainText(`godz. ${newTime}?`);
    await shot(phone, '59d-client-app-move-ask');
    // "Nie" changes nothing; "Tak" moves the visit.
    await moveAsk.getByRole('button', { name: 'Nie', exact: true }).click();
    await expect(moveAsk).toBeHidden();
    await freeTime.click();
    await phone.getByRole('alertdialog').getByRole('button', { name: 'Tak, przenieś' }).click();
    await expect(phone.getByText('Termin zmieniony.')).toBeVisible();
    await expect(
      phone.getByRole('heading', { name: new RegExp(`^${newTime} · `) }).first(),
    ).toBeVisible();
    await expect(phone.getByRole('heading', { name: 'Wybierz nowy termin' })).toBeHidden();
    await shot(phone, '59e-client-app-moved');
    await phone.getByRole('button', { name: 'Odwołaj wizytę' }).click();
    const cancelAsk = phone.getByRole('alertdialog');
    await expect(cancelAsk).toContainText('Odwołać wizytę');
    await shot(phone, '59a-client-app-cancel-ask');
    // "Nie" changes nothing.
    await cancelAsk.getByRole('button', { name: 'Nie', exact: true }).click();
    await expect(cancelAsk).toBeHidden();
    await expect(phone.getByRole('button', { name: 'Odwołaj wizytę' })).toBeVisible();
    await phone.getByRole('button', { name: 'Odwołaj wizytę' }).click();
    await phone.getByRole('alertdialog').getByRole('button', { name: 'Tak, odwołaj' }).click();
    await expect(phone.getByText('Wizyta odwołana.')).toBeVisible();
    await expect(phone.getByText('Odwołana', { exact: true })).toBeVisible();
    await expect(phone.getByRole('button', { name: 'Odwołaj wizytę' })).toBeHidden();
    await shot(phone, '59b-client-app-cancelled');
    // "Book again" books in the app: the same service and specialist, straight to free times;
    // "back" returns to the visit card.
    await phone.getByRole('button', { name: 'Umów ponownie' }).click();
    await expect(phone.getByRole('heading', { name: 'Wybierz termin' })).toBeVisible();
    // Until a time is held the specialist is said by the button that changes them.
    await expect(phone.getByRole('button', { name: 'Kasia', exact: true })).toHaveText('Kasia ▾');
    await expect(phone.getByRole('button', { name: 'Inna usługa lub specjalista' })).toBeVisible();
    await expect(phone.getByRole('button', { name: /^\d{2}:\d{2}$/ }).first()).toBeVisible();
    await shot(phone, '59f-client-app-book-again');
    await phone.getByRole('button', { name: '‹ Wróć' }).click();
    await expect(phone.getByRole('heading', { name: 'Strzyżenie męskie' })).toBeVisible();
    await phone.getByRole('button', { name: '‹ Wróć' }).click();
    await expect(phone.getByRole('tab', { name: 'Nadchodzące', selected: true })).toBeVisible();
    await expect(phone.getByText(`Zalogowano jako ${CLIENT}`)).toHaveCount(0);
    await phone.getByRole('tab', { name: 'Minione' }).click();
    await expect(phone.getByRole('tab', { name: 'Minione', selected: true })).toBeVisible();
    await phone.waitForLoadState('networkidle');
    await shot(phone, '58c-client-app-history');
    // Task 61: a signed-in client saves a salon to "Favourites" on its page and books from there.
    // The catalogue opens from the search on "Główna" (no separate "Szukaj" tab).
    await openClientTab(phone, 'home');
    await phone.getByRole('button', { name: 'Szukaj salonów i usług', exact: true }).click();
    await phone
      .getByRole('article', { name: 'Gestalt Barbershop' })
      .getByRole('button', { name: 'Zobacz salon' })
      .click();
    await expect(phone.getByRole('heading', { name: 'Gestalt Barbershop' })).toBeVisible();
    await phone.getByRole('button', { name: '♡ Dodaj do ulubionych' }).click();
    await expect(phone.getByRole('button', { name: 'Usuń z ulubionych' })).toHaveText(
      '♥ W ulubionych',
    );
    await phone.getByRole('button', { name: '‹ Wróć' }).click();
    await phone.getByRole('button', { name: '‹ Wróć' }).click();
    // Task 402/415: "Ostatnio oglądane" on "Główna", where back from the catalogue returns.
    await expect(
      phone
        .getByRole('group', { name: 'Ostatnio oglądane' })
        .getByRole('button', { name: 'Gestalt Barbershop', exact: true }),
    ).toBeVisible();
    await phone.getByRole('tab', { name: 'Profil', exact: true }).click();
    await phone.getByRole('tab', { name: 'Ulubione' }).click();
    await expect(phone.getByRole('tab', { name: 'Ulubione', selected: true })).toBeVisible();
    await expect(phone.getByRole('heading', { name: 'Gestalt Barbershop' })).toBeVisible();
    await phone.getByRole('button', { name: 'Pokaż więcej', exact: true }).click();
    await expect(
      phone.getByRole('button', { name: 'Usuń z ulubionych: Gestalt Barbershop' }),
    ).toBeVisible();
    // Task 367: "Otwarte teraz" on the saved salon, as in the catalogue.
    await expect(
      phone
        .getByRole('tabpanel', { name: 'Profil', exact: true })
        .getByLabel(/^(Otwarte · do |Zamknięte)/),
    ).toBeVisible();
    await shot(phone, '80f-client-app-favourites');
    // The salon's page opens from the list; taking it off empties the list.
    await phone.getByRole('button', { name: 'Zobacz salon: Gestalt Barbershop' }).click();
    await expect(phone.getByRole('button', { name: 'Usuń z ulubionych' })).toBeVisible();
    await phone.getByRole('button', { name: '‹ Wróć' }).click();
    await phone.getByRole('button', { name: 'Usuń z ulubionych: Gestalt Barbershop' }).click();
    await expect(
      phone.getByText('Nie masz jeszcze ulubionych salonów.', { exact: false }),
    ).toBeVisible();
    // The session is kept on the phone: opening the app again needs no new code.
    await phone.reload();
    await openClientTab(phone, 'visits');
    await expect(phone.getByRole('tab', { name: 'Nadchodzące', selected: true })).toBeVisible();
    await expect(phone.getByText(`Zalogowano jako ${CLIENT}`)).toHaveCount(0);
    await phone.getByRole('tab', { name: 'Profil', exact: true }).click();
    await phone.getByRole('button', { name: 'Wyloguj się' }).click();
    // Signed out, "Profil" offers signing in with a code from an email.
    await expect(phone.getByRole('heading', { name: 'Zaloguj się kodem z e-maila' })).toBeVisible();
    await expect(phone.getByLabel('E-mail', { exact: true })).toBeVisible();

    // The catalogue needs no sign-in: by spoken language and search, then the salon's page.
    await openClientTab(phone, 'home');
    await phone.getByRole('button', { name: 'Szukaj salonów i usług', exact: true }).click();
    await expect(phone.getByRole('heading', { name: 'Znajdź salon' })).toBeVisible();
    const salonCard = phone.getByRole('article', { name: 'Gestalt Barbershop' });
    await expect(salonCard).toBeVisible();
    // Only Alex speaks English, and that is enough to find the salon.
    await phone.getByTestId('catalog-filters').click();
    const english = phone.getByRole('button', { name: /^angielski \(\d+\)$/ });
    await english.click();
    await expect(english).toHaveAttribute('aria-pressed', 'true');
    await phone.getByRole('button', { name: /^Pokaż wyniki/ }).click();
    await expect(salonCard).toBeVisible();
    // The specialists' languages.
    await expect(salonCard.getByRole('note')).toHaveAttribute(
      'aria-label',
      'Mówimy po: polski, ukraiński, angielski',
    );
    await shot(phone, '60-client-app-catalogue');
    await phone.getByRole('button', { name: 'angielski ×', exact: true }).click();
    // Search by street, without Polish letters; a wrong city finds nothing.
    const search = phone.getByLabel('Czego szukasz? Usługa, salon, miasto lub ulica');
    await searchFor(search, 'jozefa bema');
    await expect(salonCard).toBeVisible();
    await searchFor(search, 'Gdańsk');
    await expect(phone.getByText('Nic nie znaleziono. Zmień wyszukiwanie.')).toBeVisible();
    await searchFor(search, '');
    // The salon's page: price list, opening hours, specialists with their trades.
    await salonCard.getByRole('button', { name: 'Zobacz salon' }).click();
    await expect(phone.getByRole('heading', { name: 'Gestalt Barbershop' })).toBeVisible();
    await expect(phone.getByText('Strzyżenie męskie', { exact: true })).toBeVisible();
    await expect(phone.getByText('Godziny otwarcia')).toBeVisible();
    const aboutTab = phone.getByRole('tab', { name: 'O salonie', exact: true });
    await aboutTab.click();
    await expect(aboutTab).toHaveAttribute('aria-selected', 'true');
    await expect(phone.getByText('Barber · Fryzjer')).toBeVisible();
    await shot(phone, '61-client-app-salon');
    // Signing in from a salon returns to its booking.
    await phone.getByRole('button', { name: 'Umów wizytę' }).click();
    await signInForBooking(phone, CLIENT4, true);
    await expect(phone.getByRole('heading', { name: 'Wybierz usługę' })).toBeVisible();
    await shot(phone, '64-client-app-book-service');
    await phone.getByRole('button', { name: /^Strzyżenie męskie,/ }).click();
    await expect(phone.getByRole('heading', { name: 'Wybierz specjalistę' })).toBeVisible();
    await expect(phone.getByRole('button', { name: /^Dowolny specjalista/ })).toBeVisible();
    // Task 12: each specialist's nearest free time, as on the booking page.
    const appNearest = /(Dziś wolne od|Jutro wolne od|Najbliższy wolny termin: .+,) \d\d:\d\d/;
    await expect(phone.getByRole('button', { name: /^Kasia/ })).toHaveAccessibleName(appNearest);
    await expect(phone.getByRole('button', { name: /^Dowolny specjalista/ })).toHaveAccessibleName(
      appNearest,
    );
    await shot(phone, '64d-client-app-book-staff');
    // Task 81c: "Mówi po" in the app too — only the specialists who speak the language.
    await expect(phone.getByRole('button', { name: 'ukraiński', exact: true })).toHaveCount(0);
    await phone.getByRole('button', { name: /^Mówi po/ }).click();
    await expect(phone.getByRole('button', { name: 'ukraiński', exact: true })).toBeVisible();
    await phone.getByRole('button', { name: 'angielski', exact: true }).click();
    await expect(phone.getByRole('button', { name: /^Alex/ })).toBeVisible();
    await expect(phone.getByRole('button', { name: /^Kasia/ })).toHaveCount(0);
    await expect(phone.getByRole('button', { name: /^Dowolny specjalista/ })).toHaveCount(0);
    await shot(phone, '64e-client-app-book-speaks');
    // Task 192: Ukrainian too - anyone speaking either language.
    await phone.getByRole('button', { name: 'ukraiński', exact: true }).click();
    await expect(phone.getByRole('button', { name: 'ukraiński', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(phone.getByRole('button', { name: /^Alex/ })).toBeVisible();
    await shot(phone, '192c-client-app-speaks-or');
    await phone.getByRole('button', { name: 'Wszyscy', exact: true }).click();
    await phone.getByRole('button', { name: /^Kasia/ }).click();
    await expect(phone.getByRole('heading', { name: 'Wybierz termin' })).toBeVisible();
    const bookTime = phone.getByRole('button', { name: /^\d{2}:\d{2}$/ }).first();
    await expect(bookTime).toBeVisible();
    await shot(phone, '64a-client-app-book-time');
    const bookedTime = (await bookTime.textContent())!.trim();
    await bookTime.click();
    // The time is held for 10 minutes while the client fills in the details.
    await expect(phone.getByText(/^Rezerwujemy na:/)).toBeVisible();
    await expect(phone.getByText(/Termin czeka na Ciebie jeszcze \d+:\d{2}/)).toBeVisible();
    await phone.getByRole('textbox', { name: 'Imię i nazwisko' }).fill('Marek Nowak');
    await phone.getByRole('textbox', { name: 'Telefon' }).fill('600 700 800');
    await expect(phone.getByRole('checkbox', { name: /Akceptuję regulamin/ })).toHaveCount(0);
    await shot(phone, '64b-client-app-book-details');
    await phone.getByRole('button', { name: 'Dalej', exact: true }).click();
    await expect(phone.getByRole('heading', { name: 'Jak chcesz spędzić wizytę?' })).toBeVisible();
    const chat = phone.getByRole('button', { name: 'Porozmawiać', exact: true });
    await chat.click();
    await expect(chat).toHaveAttribute('aria-pressed', 'true');
    await expect(phone.getByRole('button', { name: 'Woda', exact: true })).toHaveCount(0);
    await shot(phone, '64w-client-app-book-wishes');
    await phone.getByRole('button', { name: 'Kawa', exact: true }).click();
    await expect(phone.getByRole('link', { name: 'regulamin salonu' })).toBeVisible();
    await expect(phone.getByRole('link', { name: 'politykę prywatności' })).toBeVisible();
    await phone.getByRole('button', { name: 'Zarezerwuj' }).click();
    await expect(phone.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
    const calendarButton = phone.getByRole('button', { name: 'Dodaj do kalendarza', exact: true });
    await expect(calendarButton).toBeVisible();
    await phone.evaluate(() => {
      window.open = (url) => {
        document.body.dataset.calendarUrl = String(url);
        return null;
      };
    });
    await calendarButton.click();
    const calendarUrl = await phone.locator('body').getAttribute('data-calendar-url');
    expect(calendarUrl).toMatch(/\/calendar\.ics$/);
    const calendarFile = await phone.request.get(calendarUrl!);
    expect(calendarFile.ok()).toBeTruthy();
    expect(await calendarFile.text()).toContain('BEGIN:VCALENDAR');
    await expect(phone.getByText(`${bookedTime} ·`, { exact: false })).toBeVisible();
    await expect(phone.getByText('Strzyżenie męskie · Kasia')).toBeVisible();
    await shot(phone, '64c-client-app-booked');
    // Task 418: "Udostępnij wizytę" right after booking in the app.
    await phone.evaluate(() => {
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: async (data: ShareData) => {
          (window as unknown as { booked?: ShareData }).booked = data;
        },
      });
    });
    await phone.getByRole('button', { name: 'Udostępnij wizytę' }).click();
    await expect
      .poll(() => phone.evaluate(() => (window as unknown as { booked?: ShareData }).booked?.text))
      .toMatch(
        new RegExp(`^Moja wizyta: Strzyżenie męskie u Kasia — .+, godz\\. ${bookedTime}\\. `),
      );
    await phone.getByRole('button', { name: 'Moje wizyty', exact: true }).click();
    await expect(phone.getByRole('tab', { name: 'Nadchodzące', selected: true })).toBeVisible();
    await expect(phone.getByText('Zalogowano jako ' + CLIENT4)).toHaveCount(0);
    await phone.getByRole('tab', { name: 'Profil', exact: true }).click();
    await phone.getByRole('button', { name: 'Wyloguj się' }).click();
    await openClientTab(phone, 'home');
    await phone.getByRole('button', { name: 'Szukaj salonów i usług', exact: true }).click();
    await expect(phone.getByRole('heading', { name: 'Znajdź salon' })).toBeVisible();
    await expect(salonCard).toBeVisible();
    await phone.getByRole('button', { name: 'Język', exact: true }).click();
    await phone.getByRole('button', { name: 'UA · Українська' }).click();
    await expect(phone.getByRole('heading', { name: 'Знайти салон' })).toBeVisible();
    await shot(phone, '62-client-app-catalogue-uk');
    // Launch task L5, part 4: Turkish and Albanian in the client app too.
    await phone.getByRole('button', { name: 'Мова', exact: true }).click();
    await phone.getByRole('button', { name: 'Türkçe' }).click();
    await expect(phone.getByRole('heading', { name: 'Salon bul' })).toBeVisible();
    await expect(salonCard.getByRole('button', { name: 'Salonu gör' })).toBeVisible();
    await shot(phone, '71f-client-app-catalogue-tr');
    await phone.getByRole('button', { name: 'Dil', exact: true }).click();
    await phone.getByRole('button', { name: 'Shqip' }).click();
    await expect(phone.getByRole('heading', { name: 'Gjeni një sallon' })).toBeVisible();
    await shot(phone, '71g-client-app-catalogue-sq');
    await phone.getByRole('button', { name: 'Gjuha', exact: true }).click();
    await phone.getByRole('button', { name: 'UA · Українська' }).click();
    await expect(phone.getByRole('heading', { name: 'Знайти салон' })).toBeVisible();
    await phone.getByRole('button', { name: '‹ Назад' }).click();
    // Back returns to "Główna"; signing in (the e-mail field) is in "Profil", in Ukrainian too.
    await expect(phone.getByRole('tab', { name: 'Головна', selected: true })).toBeVisible();
    await openClientTab(phone, 'profile');
    await expect(phone.getByLabel('E-mail', { exact: true })).toBeVisible();
  } finally {
    clientApp.server.close();
  }
});
