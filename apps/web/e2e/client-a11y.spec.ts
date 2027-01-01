import {
  expect,
  request as playwrightRequest,
  test,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { mockSiteBooking, SITE_SALON } from './site-booking-fixture';
import { pl } from '../lib/i18n/pl';

/**
 * Task 234: the client's pages work with a screen reader — like the cabinet (task 230): on the
 * home page, the catalogue (list and map), a salon's booking page and "Moje wizyty" every
 * visible button and link has a name. Screenshot 234 (the booking page).
 * Task 599: on a 390 px phone the same pages, every step of booking and the visit link page
 * have no sideways scrolling, and every visible form field has a name.
 * Task 601: the salon sells a product, so the shop rows of those pages are checked as well.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `a11y-owner-${run}@example.com`;
const CLIENT = `a11y-client-${run}@example.com`;
const PHONE = { width: 390, height: 844 };
const n = Math.floor(Math.random() * 65_536);
const ADDRESS = { 'x-forwarded-for': `198.18.${n >> 8}.${n & 255}` };

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

/** A salon open for online booking (one service, one specialist). */
async function bookableSalon(baseURL: string): Promise<string> {
  if (salonSlug) return salonSlug;
  const api = await playwrightRequest.newContext({ baseURL, extraHTTPHeaders: ADDRESS });
  await json(
    await api.post('/v1/auth/register', {
      data: { email: OWNER, password: PASSWORD, name: 'A11y Owner' },
    }),
  );
  const mail = await waitForEmail(OWNER, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  await json(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  );
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      data: { email: OWNER, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  const owner = { Authorization: `Bearer ${login.accessToken}` };
  const org = await json<{ id: string }>(
    await api.post('/v1/organizations', { headers: owner, data: { name: `A11y Barber ${run}` } }),
  );
  const location = await json<{ id: string; slug: string }>(
    await api.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: `A11y Barber ${run}`,
        addressLine: 'ul. Puławska 1',
        city: 'Warszawa',
        postalCode: '02-515',
        onlineBookingEnabled: true,
        // The nearest time is soon: the client may still change it (task 599, "Zmień termin").
        clientCancelDeadlineMinutes: 0,
        bookingTerms: '# Regulamin\n\nWizyta jest bezpłatna do odwołania.',
        privacyPolicy: '# Prywatność\n\nAdministratorem danych jest salon.',
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
  const service = await json<{ id: string }>(
    await api.post(`${base}/services`, {
      headers: owner,
      data: { name: 'Strzyżenie męskie', durationMinutes: 45, priceGrosze: 9000, bufferMinutes: 0 },
    }),
  );
  const marek = await json<{ id: string }>(
    await api.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Marek', serviceIds: [service.id] },
    }),
  );
  await json(
    await api.put(`${base}/staff/${marek.id}/working-hours`, {
      headers: owner,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '08:00', end: '20:00' }],
        })),
      },
    }),
  );
  // Task 601: a product in the salon's shop, so the folded "Produkty salonu" row, "Dodać coś do
  // wizyty?" after booking and the visit link's products are checked too.
  await json(
    await api.post(`${base}/products`, {
      headers: owner,
      data: { name: 'Pomada matowa', priceGrosze: 4900, stockQuantity: 5, inSalonShop: true },
    }),
  );
  // Online booking ends with the test: the catalogue tests count their own salons.
  const saved = await json<{ version: number }>(await api.get(base, { headers: owner }));
  const off = async () =>
    json(
      await api.patch(base, {
        headers: owner,
        data: { version: saved.version, onlineBookingEnabled: false },
      }),
    );
  cleanups.push(async () => {
    await off();
    await api.dispose();
  });
  salonSlug = location.slug;
  return location.slug;
}

let salonSlug: string | undefined;
const cleanups: (() => Promise<unknown>)[] = [];
test.afterAll(async () => {
  for (const cleanup of cleanups) await cleanup();
});

/** Visible buttons and links without a name a screen reader can say. */
async function unnamedControls(page: import('@playwright/test').Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('button, [role="button"], a[href]')]
      .filter((el) => el.getClientRects().length > 0)
      .filter((el) => {
        const label = [
          el.getAttribute('aria-label'),
          el.getAttribute('aria-labelledby') ? 'labelled' : null,
          el.getAttribute('title'),
          el.textContent,
        ]
          .map((text) => (text ?? '').trim())
          .find(Boolean);
        const picture = el.querySelector('img[alt]:not([alt=""]), svg[aria-label]');
        return !label && !picture;
      })
      .map((el) => el.outerHTML.slice(0, 160)),
  );
}

test('every button and link on the client pages has a name (task 234)', async ({
  browser,
  baseURL,
}) => {
  const slug = await bookableSalon(baseURL!);
  for (const viewport of [PHONE, { width: 1280, height: 900 }]) {
    const context = await browser.newContext({ viewport, locale: 'pl-PL' });
    const page = await context.newPage();
    for (const path of ['/pl', '/pl/salons', `/pl/b/${slug}`, '/pl/c']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      expect(await unnamedControls(page), `${path} (${viewport.width}px)`).toEqual([]);
    }
    if (viewport === PHONE) {
      await page.goto(`/pl/b/${slug}`);
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: 'e2e/screenshots/234-client-booking-names.png' });
    }
    await context.close();
  }
});

/** What sticks out past the right edge of the screen (the page scrolls sideways), if anything. */
async function sideways(page: import('@playwright/test').Page): Promise<string[]> {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= width + 1) return [];
    return [...document.body.querySelectorAll('*')]
      .filter((el) => el.getBoundingClientRect().right > width + 1)
      .slice(-5)
      .map((el) => el.outerHTML.slice(0, 160));
  });
}

/** Visible form fields without a name a screen reader can say (a label, aria-label, title). */
async function unnamedFields(page: import('@playwright/test').Page): Promise<string[]> {
  return page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        'input:not([type="hidden"]), select, textarea',
      ),
    ]
      .filter((el) => el.getClientRects().length > 0)
      .filter((el) => {
        const labelled = [...(el.labels ?? [])].some((label) => label.textContent?.trim());
        return (
          !labelled &&
          !el.getAttribute('aria-label')?.trim() &&
          !el.getAttribute('aria-labelledby') &&
          !el.getAttribute('title')?.trim()
        );
      })
      .map((el) => el.outerHTML.slice(0, 160)),
  );
}

async function phoneCheck(page: import('@playwright/test').Page, step: string) {
  await page.waitForLoadState('networkidle');
  expect(await sideways(page), `${step}: sideways scrolling at 390 px`).toEqual([]);
  expect(await unnamedFields(page), `${step}: fields without a name`).toEqual([]);
  expect(await unnamedControls(page), `${step}: buttons without a name`).toEqual([]);
}

test('a 390 px phone: no sideways scrolling, every field has a name (task 599)', async ({
  browser,
  baseURL,
}) => {
  const slug = await bookableSalon(baseURL!);
  const context = await browser.newContext({
    viewport: PHONE,
    locale: 'pl-PL',
    isMobile: true,
    hasTouch: true,
    extraHTTPHeaders: freshAddress(),
  });
  const page = await context.newPage();
  for (const path of ['/pl', '/pl/salons', '/pl/c']) {
    await page.goto(path);
    await phoneCheck(page, path);
  }

  // Booking step by step: services → times → details → code → booked.
  await page.goto(`/pl/b/${slug}`);
  await phoneCheck(page, 'services');
  const productsRow = page.getByRole('button', { name: 'Produkty salonu (1)' });
  await productsRow.click();
  await expect(page.getByTestId('salon-products').getByText('Pomada matowa')).toBeVisible();
  await phoneCheck(page, 'services, Produkty salonu open');
  await productsRow.click();
  await page
    .getByRole('button', { name: /Strzyżenie/ })
    .first()
    .click();
  const times = page.locator('.times button').first();
  const marek = page.getByRole('button', { name: /Marek/ });
  await expect(times.or(marek).first()).toBeVisible();
  if (await marek.isVisible()) {
    await phoneCheck(page, 'specialists');
    await marek.click();
  }
  await expect(times).toBeVisible();
  await phoneCheck(page, 'times');
  await times.click();
  await expect(page.getByLabel('Imię i nazwisko')).toBeVisible();
  await phoneCheck(page, 'details');
  await page.getByLabel('Imię i nazwisko').fill('Anna Kowalska');
  await page.getByLabel('Telefon').fill('600 100 299');
  await page.getByLabel('E-mail').fill(CLIENT);
  await page.getByLabel(/Akceptuję regulamin rezerwacji/).check();
  await page.getByRole('button', { name: 'Wyślij kod' }).click();
  const codeMail = await waitForEmail(CLIENT, /Kod potwierdzenia/);
  await expect(page.getByLabel('Kod z e-maila')).toBeVisible();
  await phoneCheck(page, 'code');
  await page.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(codeMail.text)![1]!);
  await page.getByRole('button', { name: 'Potwierdź wizytę' }).click();
  await expect(page.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
  await phoneCheck(page, 'booked');
  const offer = page.getByTestId('booked-products');
  await offer.getByRole('button', { name: '+ Dodaj produkt do tej wizyty' }).click();
  await expect(offer.getByRole('button', { name: /^Odbiorę przy wizycie/ })).toHaveCount(1);
  await phoneCheck(page, 'booked, Dodać coś do wizyty open');

  // The visit link from the email, and its "Zmień termin" with the times.
  const confirmation = await waitForEmail(CLIENT, /Wizyta potwierdzona/);
  await page.goto(/(\/pl\/m\/\S+)/.exec(confirmation.text)![1]!);
  await expect(page.getByText('Potwierdzona')).toBeVisible();
  await phoneCheck(page, 'visit link');
  await page.getByRole('button', { name: 'Zmień termin' }).click();
  await expect(page.getByRole('region', { name: 'Zmień termin' })).toBeVisible();
  await phoneCheck(page, 'visit link, Zmień termin');
  await page.screenshot({ path: 'e2e/screenshots/599-phone-visit-reschedule.png', fullPage: true });
  await context.close();
});

// ── A keyboard and a screen reader through the whole booking (WCAG 2.2 AA) ──

/** What live regions say from now on, in the order it is said. */
async function listen(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    new MutationObserver((changes) => {
      for (const { target, addedNodes } of changes) {
        for (const node of [target, ...addedNodes]) {
          const element = node instanceof Element ? node : node.parentElement;
          const regions = '[aria-live], [role="alert"], [role="status"]';
          const live = element?.closest(regions) ?? element?.querySelector(regions);
          const text = live?.textContent?.trim();
          // A whole new screen is not news by itself: only what a live region says.
          if (text && said.at(-1) !== text) said.push(text);
        }
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  return () => page.evaluate(() => (window as unknown as { said: string[] }).said);
}

/** Opens the salon page and goes to the contact details with the keyboard only. */
async function openDetails(page: Page) {
  await page.goto(`/pl/b/${SITE_SALON}`);
  await page.getByRole('button', { name: /^Strzyżenie/ }).press('Enter');
  await page.getByRole('button', { name: /^Ola/ }).press('Enter');
  await page.getByRole('button', { name: /^11:00/ }).press('Enter');
  await expect(page.getByLabel(pl.booking.name)).toBeVisible();
}

test('the focus goes to the new heading after every step of the booking', async ({ page }) => {
  await mockSiteBooking(page);
  await page.goto(`/pl/b/${SITE_SALON}`);
  const service = page.getByRole('button', { name: /^Strzyżenie/ });
  await expect(service).toBeVisible();
  // The first screen takes no focus: the page starts from its top.
  await expect(page.locator('body')).toBeFocused();
  await service.press('Enter');
  const heading = (name: string) => page.getByRole('heading', { name, exact: true });
  await expect(heading('Strzyżenie')).toBeFocused();
  await expect(heading('Strzyżenie')).toHaveAccessibleDescription(pl.booking.stepStaff);
  await page.getByRole('button', { name: /^Ola/ }).press('Enter');
  await expect(heading('Strzyżenie')).toBeFocused();
  await expect(heading('Strzyżenie')).toHaveAccessibleDescription(pl.booking.stepTime);
  // A day with no free time says so, not only with its colour.
  await expect(page.locator('.day-strip button.full').first()).toHaveAccessibleDescription(
    pl.booking.noSlotsDay,
  );
  await page.getByRole('button', { name: /^11:00/ }).press('Enter');
  await expect(heading(pl.booking.yourDetails)).toBeFocused();
  await page.getByLabel(pl.booking.name).fill('Anna Kowalska');
  await page.locator('input[type="tel"]').fill('+48 600 100 200');
  await page.locator('input[type="email"]').fill('anna@example.com');
  await page.locator('#booking-terms').press('Space');
  await page.getByRole('button', { name: pl.booking.sendCode }).press('Enter');
  await expect(heading(pl.booking.codeTitle)).toBeFocused();
  await page.locator('#booking-code').fill('123456');
  await page.locator('#booking-code').press('Enter');
  await expect(heading(pl.booking.doneTitle)).toBeFocused();
});

test('the held time is not said every second: 2 minutes, 30 seconds and the end', async ({
  page,
}) => {
  await mockSiteBooking(page);
  await openDetails(page);
  const said = await listen(page);
  await page.clock.runFor(60_000);
  await expect(page.locator('.timer')).toContainText(/(8:5\d|9:00)/);
  expect(await said()).toEqual([]);
  await page.clock.runFor(7 * 60_000 + 5_000);
  await expect.poll(said).toHaveLength(1);
  expect((await said())[0]).toContain('2 minuty');
  await page.clock.runFor(60_000);
  expect(await said()).toHaveLength(1);
  await page.clock.runFor(30_000);
  await expect.poll(said).toHaveLength(2);
  expect((await said())[1]).toContain('30 sekund');
  await page.clock.runFor(40_000);
  await expect.poll(said).toContain(pl.errors.HOLD_EXPIRED);
});

test('"2 minutes left. Extend?": one button, the focus and the typed name stay', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const salon = await mockSiteBooking(page);
  await openDetails(page);
  const name = page.getByLabel(pl.booking.name);
  await name.fill('Anna');
  const said = await listen(page);
  const extend = page.getByRole('button', { name: pl.booking.extendHold, exact: true });
  await page.clock.runFor(7 * 60_000);
  await expect(extend).toHaveCount(0);
  await page.clock.runFor(65_000);
  await expect(extend).toBeInViewport({ ratio: 1 });
  await expect(extend).toHaveAccessibleDescription(pl.booking.extendAsk);
  // The client is not taken away from the field, and is told once.
  await expect(name).toBeFocused();
  await page.clock.runFor(70_000);
  await expect(page.locator('.hold-extend')).toContainText(pl.booking.extendAskLess);
  expect(await said()).toEqual([pl.booking.extendAsk]);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  await extend.focus();
  await page.keyboard.press('Enter');
  await expect(extend).toHaveCount(0);
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('Anna');
  await expect(page.locator('.timer')).toContainText(/(9:5\d|10:00)/);
  await expect.poll(async () => (await said()).at(-1)).toContain('10 minut');
  expect(salon.extended).toBe(1);
  // The old end passes, and the question comes back before the new one. A mouse click works too.
  await page.clock.runFor(8 * 60_000 + 5_000);
  await extend.click();
  await expect(extend).toHaveCount(0);
  await expect(name).toBeFocused();
  expect(salon.extended).toBe(2);
});

test('a time that cannot be held longer says so and ends as before', async ({ page }) => {
  await mockSiteBooking(page, { extend: 'refused' });
  await openDetails(page);
  const name = page.getByLabel(pl.booking.name);
  await name.fill('Anna');
  const said = await listen(page);
  await page.clock.runFor(8 * 60_000 + 5_000);
  const extend = page.getByRole('button', { name: pl.booking.extendHold, exact: true });
  await extend.press('Enter');
  await expect(page.locator('.hold-extend')).toContainText(pl.booking.extendRefused);
  await expect(extend).toHaveCount(0);
  await expect(name).toBeFocused();
  await expect.poll(said).toContain(pl.booking.extendRefused);
  await page.clock.runFor(2 * 60_000);
  await expect.poll(said).toContain(pl.errors.HOLD_EXPIRED);
  await expect(name).toHaveCount(0);
});

test('after the last extension the time is not offered again', async ({ page }) => {
  await mockSiteBooking(page, { extend: 'last' });
  await openDetails(page);
  await page.clock.runFor(8 * 60_000 + 5_000);
  const extend = page.getByRole('button', { name: pl.booking.extendHold, exact: true });
  await extend.click();
  await expect(extend).toHaveCount(0);
  const said = await listen(page);
  await page.clock.runFor(8 * 60_000 + 5_000);
  await expect.poll(async () => (await said()).at(-1)).toContain('2 minuty');
  expect(await said()).not.toContain(pl.booking.extendAsk);
  await expect(extend).toHaveCount(0);
});

test('the same time that cannot be held anew stays held, and the client is told', async ({
  page,
}) => {
  await mockSiteBooking(page, { again: 'refused' });
  await openDetails(page);
  await page.getByRole('button', { name: pl.booking.changeTime, exact: true }).click();
  await page.getByRole('button', { name: /^11:00/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: pl.booking.extendRefused })).toBeVisible();
  await expect(page.getByLabel(pl.booking.name)).toBeVisible();
  await expect(page.locator('.timer')).toBeVisible();
});

test('Tab stays inside an opened photo of the salon', async ({ page }) => {
  await mockSiteBooking(page);
  await page.goto(`/pl/b/${SITE_SALON}`);
  const photo = page.locator('.salon-photos button').first();
  await page
    .locator('details', { has: page.locator('.salon-photos') })
    .locator('summary')
    .first()
    .press('Enter');
  await photo.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const seen = new Set<string>();
  for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    const focused = dialog.locator('button:focus');
    await expect(focused).toHaveCount(1);
    seen.add((await focused.getAttribute('aria-label')) ?? '');
  }
  expect(seen.size).toBe(3);
  await page.keyboard.press('Escape');
  await expect(photo).toBeFocused();
});

test('every page of the client has its own title in the tab', async ({ page }) => {
  await mockSiteBooking(page);
  const titles: [string, string][] = [
    ['', pl.clientNav.homeTitle],
    ['/login', pl.auth.loginTitle],
    ['/register', pl.auth.registerTitle],
    ['/forgot-password', pl.auth.forgotTitle],
    ['/reset-password?token=x', pl.auth.resetTitle],
    ['/verify-email?token=x', pl.auth.confirmEmail],
    ['/m/x', pl.manage.title],
    ['/order/x', pl.delivery.orders],
    ['/w/x', pl.waitlist.title],
    ['/wo/x', pl.waitlist.offerTitle],
    ['/u/x', pl.unsubscribe.title],
    ['/invite/x', pl.invite.title],
    [`/b/${SITE_SALON}/regulamin`, pl.legal.terms],
    [`/b/${SITE_SALON}/privacy`, pl.legal.privacy],
  ];
  for (const [path, title] of titles) {
    await page.goto(`/pl${path}`);
    await expect
      .soft(page, path)
      .toHaveTitle(new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('the focus goes to the code field on both sign-in pages', async ({ page }) => {
  await mockSiteBooking(page);
  await page.goto('/pl/c');
  await page.locator('input[type="email"]').fill('anna@example.com');
  await page.locator('input[type="email"]').press('Enter');
  const code = page.locator('input[autocomplete="one-time-code"]');
  await expect(code).toBeFocused();
  await expect(code).toHaveAccessibleDescription(/anna@example\.com/);
  await page.goto('/pl/login?via=code');
  await page.locator('input[name="email"]').fill('anna@example.com');
  await page.locator('input[name="email"]').press('Enter');
  await expect(page.locator('input[name="code"]')).toBeFocused();
});
