import { randomUUID } from 'node:crypto';
import {
  expect,
  type APIRequestContext,
  type APIResponse,
  type Browser,
  type Locator,
  type Page,
} from '@playwright/test';
import { freshAddress } from './addresses';
import { DICTIONARIES } from '../lib/i18n/locales';
import type { Dict } from '../lib/i18n/pl';
import { waitForEmail } from './mailpit';

/**
 * J078–J089: a real salon with "awkward but possible" data for the web pages — made only through
 * the API. No name has Polish or Cyrillic letters, so a letter of another language on a page is an
 * untranslated interface string.
 */
export const WEB_WIDTHS = [320, 390, 768, 1440] as const;
export const WEB_LOCALES = ['pl', 'en', 'uk', 'ru'] as const;
/** The dearest service or product the API accepts: 100 000 zł. */
export const TOP_PRICE = 10_000_000;
export const LONG_WORD = 'Maximilianoalexandrowiczowska'.repeat(2);

export async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

type Auth = { Authorization: string };
type Id = { id: string };
type Versioned = Id & { version: number };

export async function registerOwner(api: APIRequestContext) {
  const email = `web-${randomUUID()}@example.com`;
  const password = randomUUID();
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password, name: 'Owner Test' },
    }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]!);
  await json(await api.post('/v1/auth/verify-email', { data: { token } }));
  const { accessToken } = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password, clientType: 'mobile' },
    }),
  );
  return { email, password, auth: { Authorization: `Bearer ${accessToken}` } as Auth };
}

export type WebSalon = Awaited<ReturnType<typeof createSalon>>;

export async function createSalon(api: APIRequestContext, extra: Record<string, unknown> = {}) {
  const owner = await registerOwner(api);
  const name = 'Barber Studio ' + randomUUID().slice(0, 8);
  // `send` lets a test use its own `request`: the one of beforeAll ends with it.
  const post = async <T = Versioned>(path: string, data: object, send = api): Promise<T> =>
    json<T>(await send.post(path, { headers: owner.auth, data }));
  const put = async <T = unknown>(path: string, data: object): Promise<T> =>
    json<T>(await api.put(path, { headers: owner.auth, data }));
  const patch = async <T = unknown>(path: string, data: object): Promise<T> =>
    json<T>(await api.patch(path, { headers: owner.auth, data }));
  const get = async <T>(path: string): Promise<T> =>
    json<T>(await api.get(path, { headers: owner.auth }));
  const organization = await post('/v1/organizations', { name });
  const org = `/v1/organizations/${organization.id}`;
  const location = await post<Versioned & { slug: string }>(`${org}/locations`, {
    name,
    addressLine: 'Testowa 1',
    city: 'Warszawa',
    postalCode: '02-515',
    onlineBookingEnabled: true,
    minLeadMinutes: 0,
    bookingTerms: 'Booking terms of the test salon.',
    privacyPolicy: 'The salon is the data controller.',
    ...extra,
  });
  return {
    ...owner,
    name,
    org,
    base: `${org}/locations/${location.id}`,
    slug: location.slug,
    post,
    put,
    patch,
    get,
  };
}

/** Working every day from 08:00 to 20:00. */
export async function addStaff(salon: WebSalon, displayName: string, serviceIds: string[]) {
  const staff = await salon.post(`${salon.base}/staff`, { displayName, serviceIds });
  await salon.put(`${salon.base}/staff/${staff.id}/working-hours`, {
    days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday,
      intervals: [{ start: '08:00', end: '20:00' }],
    })),
  });
  return staff;
}

export function warsawDay(offset = 0): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const day = new Date(today + 'T12:00:00Z');
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
}

/** Services, specialists, clients and visits with every "awkward" value the API accepts. */
export async function fillSalon(salon: WebSalon) {
  const { base, org, post, patch } = salon;
  const service = (name: string, durationMinutes: number, priceGrosze: number) =>
    post(`${base}/services`, { name, durationMinutes, priceGrosze });
  const cut = await service('Haircut', 30, 9_000);
  const free = await service('Free consultation', 15, 0);
  const dear = await service('Premium ' + 'long service name '.repeat(5).trim(), 90, TOP_PRICE);
  const retired = await service('Retired service', 30, 5_000);
  const serviceIds = [cut.id, free.id, dear.id, retired.id];
  const anna = await addStaff(salon, 'Anna', serviceIds);
  const long = await addStaff(salon, LONG_WORD, serviceIds);
  // On the team, but gives no services and works no hours.
  await post(`${base}/staff`, { displayName: 'Idle Specialist', serviceIds: [] });

  const regular = await post(`${org}/customers`, {
    name: 'Regular Client',
    phone: '+48600100200',
    email: `regular-${randomUUID()}@example.com`,
    tags: ['VIP'],
    note: 'Prefers mornings. '.repeat(20),
  });
  const visit = (data: object) =>
    post(`${base}/appointments`, { staffId: anna.id, serviceId: cut.id, ...data });
  const nameless = await visit({
    start: warsawDay(-1) + 'T09:00:00Z',
    alreadyHappened: true,
    serviceId: retired.id,
    customer: { name: 'W'.repeat(100), phone: '' },
  });
  const expensive = await visit({
    start: warsawDay(1) + 'T09:00:00Z',
    serviceId: dear.id,
    staffId: long.id,
    customerId: regular.id,
  });
  const gratis = await visit({
    start: warsawDay(1) + 'T12:00:00Z',
    serviceId: free.id,
    customer: { name: 'Phone Only', phone: '+48600100201' },
  });
  // A service and a specialist that have visits can only be hidden.
  await patch(`${base}/services/${retired.id}`, { version: retired.version, active: false });
  return { cut, free, dear, retired, anna, long, regular, nameless, expensive, gratis };
}

export async function signInCabinet(
  browser: Browser,
  salon: { email: string; password: string },
): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
    extraHTTPHeaders: freshAddress(),
  });
  const page = await context.newPage();
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(salon.email);
  await page.getByLabel('Hasło').fill(salon.password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/pl\/app\//);
  return page;
}

/** What a person would call broken on this screen, in words. Empty when everything fits. */
export async function layoutProblems(root: Page | Locator): Promise<string[]> {
  const body = 'goto' in root ? root.locator('body') : root;
  await body.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  return body.evaluate((element) => {
    const found: string[] = [];
    const page = document.documentElement;
    if (page.scrollWidth > innerWidth) found.push(`page is ${page.scrollWidth}px wide`);
    const name = (e: Element) =>
      `${e.tagName.toLowerCase()}.${e.className} "${(e.textContent ?? '').trim().slice(0, 40)}"`;
    // A box that scrolls sideways on purpose, or that ends the text with "…".
    const scrolls = (box: Element) => /auto|scroll/.test(getComputedStyle(box).overflowX);
    const inScroller = (e: Element) => {
      for (let box: Element | null = e; box; box = box.parentElement) if (scrolls(box)) return true;
      return false;
    };
    const shortened = (e: Element) => {
      for (let box: Element | null = e; box; box = box.parentElement) {
        const css = getComputedStyle(box);
        if (css.textOverflow === 'ellipsis' || css.webkitLineClamp !== 'none') return true;
        if (css.clipPath !== 'none' || css.clip !== 'auto') return true;
      }
      return false;
    };
    const range = document.createRange();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement!;
      if (!node.textContent?.trim() || !parent.checkVisibility({ visibilityProperty: true }))
        continue;
      if (/^(SCRIPT|STYLE|OPTION|NOSCRIPT)$/.test(parent.tagName) || shortened(parent)) continue;
      range.selectNodeContents(node);
      const lines = [...range.getClientRects()].filter((line) => line.width > 1);
      if (!lines.length) continue;
      const left = Math.min(...lines.map((line) => line.left));
      const right = Math.max(...lines.map((line) => line.right));
      if (!inScroller(parent) && (left < -1 || right > innerWidth + 1))
        found.push('off screen: ' + name(parent));
      else {
        // Text that sticks out of its own card, button or field.
        for (let box: Element | null = parent; box && box !== element; box = box.parentElement) {
          const css = getComputedStyle(box);
          if (scrolls(box)) break;
          if (css.position === 'absolute' || css.display === 'inline') continue;
          const edge = box.getBoundingClientRect();
          if (edge.width > 1 && (right > edge.right + 8 || left < edge.left - 8)) {
            found.push(`sticks out ${Math.round(right - edge.right)}px: ` + name(parent));
            break;
          }
        }
      }
    }
    for (const control of element.querySelectorAll('button, a, input, select, textarea')) {
      if (!control.checkVisibility({ visibilityProperty: true })) continue;
      const box = control.getBoundingClientRect();
      if (box.width > 1 && !inScroller(control) && (box.left < -1 || box.right > innerWidth + 1))
        found.push('control off screen: ' + name(control));
      const label =
        control.getAttribute('aria-label') ||
        control.getAttribute('aria-labelledby') ||
        control.getAttribute('title') ||
        control.textContent?.trim() ||
        control.querySelector('img[alt]:not([alt=""])') ||
        (control as HTMLInputElement).labels?.length ||
        (control as HTMLInputElement).placeholder;
      if (!label && (control as HTMLInputElement).type !== 'hidden')
        found.push('no name: ' + control.outerHTML.slice(0, 120));
    }
    return [...new Set(found)];
  });
}

/** Letters of another language in the interface: an untranslated string. */
export async function foreignWords(page: Page, locale: string): Promise<string[]> {
  const text = await page.locator('body').innerText();
  const cyrillic = text.match(/[А-Яа-яІіЇїЄєҐґ]+/g) ?? [];
  const polish = (text.match(/\S*[ąćęłńśźżĄĆĘŁŃŚŹŻ]\S*/g) ?? []).filter(
    (word) => !/^(Polski|Język|[(/]?zł[).,;:/]*)$/.test(word),
  );
  const ukrainian = text.match(/\S*[іїєґІЇЄҐ]\S*/g) ?? [];
  const russian = text.match(/\S*[ыэъёЫЭЪЁ]\S*/g) ?? [];
  if (locale === 'pl') return cyrillic;
  if (locale === 'en') return [...cyrillic, ...polish];
  return [...polish, ...(locale === 'uk' ? russian : ukrainian)];
}

/** Runs `check` at each width and collects what is broken. */
export async function problemsAtWidths(
  page: Page,
  label: string,
  root: Page | Locator = page,
): Promise<string[]> {
  const found: string[] = [];
  for (const width of WEB_WIDTHS) {
    await page.setViewportSize({ width, height: width < 768 ? 800 : 900 });
    found.push(...(await layoutProblems(root)).map((text) => `${label} ${width}px: ${text}`));
    if (process.env.J_SHOTS)
      await page.screenshot({
        path: `${process.env.J_SHOTS}/${label.replace(/[^\w-]+/g, '_')}-${width}.png`,
        fullPage: true,
      });
  }
  return found;
}

/** The code from the client's booking or sign-in email. */
export async function emailCode(email: string, subject: RegExp): Promise<string> {
  const mail = await waitForEmail(email, subject);
  return /\b(\d{6})\b/.exec(mail.text)![1]!;
}

/** Answers `times` requests to `url` as a busy server, then lets the real one answer. */
export async function failFirst(page: Page, url: RegExp, times = 1): Promise<() => number> {
  let failed = 0;
  await page.route(url, (route) => {
    if (failed >= times) return route.fallback();
    failed += 1;
    return route.fulfill({
      status: 503,
      json: { error: { code: 'INTERNAL_ERROR', message: 'busy' } },
    });
  });
  return () => failed;
}

/** Tab from the top of the page until `target` has the focus: it can be reached without a mouse. */
export async function tabTo(page: Page, target: Locator, limit = 60): Promise<void> {
  await expect(target).toBeVisible();
  for (let i = 0; i < limit; i++) {
    if (await target.evaluate((e) => e === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`not reached with Tab: ${target.toString()}`);
}

/** A client signed in to "Moje wizyty" in this browser, by the code from the email. */
export async function signInClient(page: Page, email: string): Promise<void> {
  await page.goto('/pl/c');
  await page.getByLabel('E-mail').fill(email);
  await page.getByRole('button', { name: 'Wyślij kod' }).click();
  const field = page.getByLabel('Kod z e-maila').or(page.locator('#visits-code'));
  await field.fill(await emailCode(email, /Kod logowania do Twoich wizyt/));
  await page.getByRole('button', { name: 'Zaloguj się', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Nadchodzące' })).toBeVisible();
}

/** A visit booked online by a client who confirmed the code from the email. */
export async function bookOnline(
  api: APIRequestContext,
  salon: WebSalon,
  data: { serviceId: string; staffId: string; start: string; email: string; name?: string },
) {
  const { email, name = 'Online Client', ...slot } = data;
  const hold = await json<{ holdId: string; holdToken: string }>(
    await api.post(`/v1/public/locations/${salon.slug}/holds`, {
      headers: freshAddress(),
      data: slot,
    }),
  );
  await json(
    await api.post(`/v1/public/holds/${hold.holdId}/code`, {
      headers: freshAddress(),
      data: {
        holdToken: hold.holdToken,
        name,
        phone: '+48600100300',
        email,
        acceptTerms: true,
      },
    }),
  );
  return json<{ appointment: { id: string }; manageToken: string }>(
    await api.post(`/v1/public/holds/${hold.holdId}/confirm`, {
      headers: freshAddress(),
      data: { holdToken: hold.holdToken, code: await emailCode(email, /Kod potwierdzenia/) },
    }),
  );
}

export interface Screen {
  name: string;
  path: string;
  /** Buttons pressed one after another: in the open sheet, or on the page when there is none. */
  press?: (t: Dict) => (string | RegExp)[];
  /** Must be on the screen before it is judged. */
  see: (t: Dict) => string | RegExp;
}

/** Opens every screen in the four languages of the cabinet and says what is broken on it. */
export async function walkScreens(
  page: Page,
  screens: Screen[],
  locales: readonly (typeof WEB_LOCALES)[number][] = WEB_LOCALES,
): Promise<string[]> {
  const broken: string[] = [];
  for (const locale of locales) {
    const t = DICTIONARIES[locale];
    for (const screen of screens) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`/${locale}${screen.path}`);
      const sheet = page.getByRole('dialog');
      for (const name of screen.press?.(t) ?? []) {
        // The page is ready when its own buttons are there; an open sheet covers them.
        const root = (await sheet.count()) ? sheet.last() : page.locator('main');
        const target = root.getByRole('button', { name, exact: true }).first();
        await target.click({ timeout: 15_000 });
      }
      await expect(
        ((await sheet.count()) ? sheet.last() : page.locator('main'))
          .getByText(screen.see(t))
          .filter({ visible: true })
          .first(),
      ).toBeVisible();
      await expect(page.locator('main .spinner')).toHaveCount(0);
      await page.locator('main details, [role=dialog] details').evaluateAll((all) => {
        for (const one of all) (one as HTMLDetailsElement).open = true;
      });
      const label = `${screen.name} ${locale}`;
      broken.push(...(await problemsAtWidths(page, label)));
      broken.push(...(await foreignWords(page, locale)).map((word) => `${label}: "${word}"`));
    }
  }
  return broken;
}

/** A specialist with an account of their own, invited by the salon and signed in. */
export async function inviteStaff(
  api: APIRequestContext,
  salon: WebSalon,
  staffMemberId: string,
  staffCategoryId?: string,
) {
  const person = await registerOwner(api);
  const places = await salon.get<{ id: string }[]>(`${salon.org}/locations`);
  await json(
    await api.post(`${salon.org}/invitations`, {
      headers: salon.auth,
      data: {
        email: person.email,
        role: 'staff',
        locationIds: [places[0]!.id],
        staffMemberId,
        staffCategoryId,
      },
    }),
  );
  const mail = await waitForEmail(person.email, /zapros|Zapros/i);
  const token = /\/invite\/(\S+)/.exec(mail.text)![1]!;
  await json(await api.post(`/v1/invitations/${token}/accept`, { headers: person.auth }));
  return { email: person.email, password: person.password };
}
