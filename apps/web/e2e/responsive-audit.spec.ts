import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Browser,
  type Page,
} from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

/**
 * Audit 08.12.2026, stage 12 (responsive-audit.md): no page of the site or the cabinet scrolls
 * sideways at any of the audited widths, in all four languages (PL, EN, UA, RU). Each page is
 * opened once per language and then measured at every width by resizing the window (a resize
 * re-lays the page out as a fresh load would).
 * Also: in EN/UA/RU the cabinet shows no Polish words (the test salon's own data has no Polish
 * letters, so any "ą/ę/ł/ś…" on the page is an untranslated interface string), and in PL/EN no
 * Cyrillic.
 * Regressions found by the audit: the report figures ("PLN 2,660.00") and the period tabs widened
 * the page on a phone; the settings card was cut off beside the menu on a tablet (UA/RU, 768 px).
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `responsive-${run}@example.com`;
const LOCALES = ['pl', 'en', 'uk', 'ru'] as const;
const WIDTHS = [320, 360, 375, 390, 414, 430, 768, 1024, 1280, 1440];

const CABINET = [
  'calendar',
  'clients',
  'services',
  'team',
  'reports',
  'reviews',
  'loyalty',
  'happy-hours',
  'vouchers',
  'shop',
  'shop/orders',
  'shop/settings',
  'waitlist',
  'cancellation-guard',
  'history',
  'notifications',
  'settings',
  'online-booking',
  'more',
];

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

/** The owner with a public salon: one service and one specialist, all names without Polish letters. */
async function ownerWithSalon(api: APIRequestContext): Promise<string> {
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email: OWNER, password: PASSWORD, name: 'Owner Test' },
    }),
  );
  const mail = await waitForEmail(OWNER, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  await json(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  );
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email: OWNER, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  const owner = { Authorization: `Bearer ${login.accessToken}` };
  const org = await json<{ id: string }>(
    await api.post('/v1/organizations', {
      headers: owner,
      data: { name: `Responsive Barber Studio ${run}` },
    }),
  );
  const location = await json<{ id: string; slug: string }>(
    await api.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: `Responsive Barber Studio With A Rather Long Name ${run}`,
        addressLine: 'ul. Testowa 1',
        city: 'Warszawa',
        postalCode: '02-515',
        onlineBookingEnabled: true,
        bookingTerms: 'Booking terms of the test salon.',
        privacyPolicy: 'The salon is the data controller.',
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
  const service = await json<{ id: string }>(
    await api.post(`${base}/services`, {
      headers: owner,
      data: {
        name: 'Classic haircut with beard trim and hot towel finish',
        durationMinutes: 45,
        priceGrosze: 1_234_500,
      },
    }),
  );
  await json(
    await api.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Maximilian-Alexander', serviceIds: [service.id] },
    }),
  );
  return location.slug;
}

/** The page at each width: the document is no wider than the window. */
async function checkWidths(page: Page, label: string): Promise<void> {
  const wide: string[] = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 768 ? 800 : 900 });
    // Two frames: the resize is laid out before measuring.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
    if (scroll > width) wide.push(`${width}px → ${scroll}px`);
  }
  expect(wide, `${label} scrolls sideways`).toEqual([]);
}

async function signedInPage(browser: Browser, locale: string): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
    // Each language from its own address: the cabinet refreshes its session on every page load.
    extraHTTPHeaders: freshAddress(),
  });
  const page = await context.newPage();
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(OWNER);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/pl\/app\/calendar/);
  if (locale !== 'pl') await page.goto(`/${locale}/app/calendar`);
  return page;
}

let slug = '';

test.describe.serial('responsive audit (stage 12)', () => {
  test('public pages fit every width in PL, EN, UA and RU', async ({ browser, request }) => {
    test.setTimeout(300_000);
    slug = await ownerWithSalon(request);
    for (const locale of LOCALES) {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 900 },
        timezoneId: 'Europe/Warsaw',
        extraHTTPHeaders: freshAddress(),
      });
      const page = await context.newPage();
      for (const path of ['', '/salons', `/b/${slug}`, '/c', '/login', '/register']) {
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.goto(`/${locale}${path}`);
        await page.waitForLoadState('networkidle');
        await checkWidths(page, `/${locale}${path}`);
      }
      await context.close();
    }
  });

  test('the salon page fits a phone with text at 200 % in every language', async ({ browser }) => {
    test.setTimeout(120_000);
    expect(slug, 'the salon from the first test').not.toBe('');
    for (const locale of LOCALES) {
      for (const width of [320, 390]) {
        // A phone: the "install the app" banner shows above the page.
        const context = await browser.newContext({
          viewport: { width, height: 800 },
          isMobile: true,
          hasTouch: true,
          timezoneId: 'Europe/Warsaw',
          extraHTTPHeaders: freshAddress(),
        });
        const page = await context.newPage();
        await page.goto(`/${locale}/b/${slug}`);
        await page.waitForLoadState('networkidle');
        // The browser's "larger text" setting scales the root font size.
        await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
        await expect(page.locator('.progress')).toBeVisible();
        const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(scroll, `/${locale}/b/… at ${width}px, 200 % text`).toBeLessThanOrEqual(width);
        await context.close();
      }
    }
  });

  test('cabinet pages fit every width and speak one language', async ({ browser }) => {
    test.setTimeout(600_000);
    expect(slug, 'the salon from the first test').not.toBe('');
    for (const locale of LOCALES) {
      const page = await signedInPage(browser, locale);
      for (const path of CABINET) {
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.goto(`/${locale}/app/${path}`);
        await page.waitForLoadState('networkidle');
        await expect(page).toHaveURL(new RegExp(`/${locale}/app/`));
        await checkWidths(page, `/${locale}/app/${path}`);
        const text = await page.locator('body').innerText();
        if (locale === 'pl' || locale === 'en') {
          expect(text.match(/[А-Яа-яІіЇїЄєҐґ]+/g), `Cyrillic on /${locale}/app/${path}`).toBeNull();
        }
        if (locale !== 'pl') {
          // "Polski" in the language list and the reserved country name are not interface text;
          // the zloty is written "zł" in every language (alone, or next to punctuation).
          const polish = (text.match(/\S*[ąćęłńśźżĄĆĘŁŃŚŹŻ]\S*/g) ?? []).filter(
            (word) => !/^(Polski|Język|[(/]?zł[).,;:/]*)$/.test(word),
          );
          expect(polish, `Polish words on /${locale}/app/${path}`).toEqual([]);
        }
      }
      await page.context().close();
    }
  });
});
