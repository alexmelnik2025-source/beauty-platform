import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { masterPicksWords } from '../components/shop/masterPicksWords';
import { DASHBOARD_LOCALES, DICTIONARIES, LOCALES, pickLocale } from '../lib/i18n/locales';
import { mockBookingSteps } from './booking-steps-fixture';
import { layoutProblems } from './web-salon';

/**
 * Owner 01.01.2027: what clients see is also in the languages of the European Union (all but Irish
 * and Maltese), as it was done for Turkish and Albanian. The first part reads the
 * dictionaries and needs no server.
 */
const NEW = [
  'lt',
  'de',
  'fr',
  'es',
  'it',
  'pt',
  'lv',
  'et',
  'cs',
  'sk',
  'nl',
  'ro',
  'bg',
  'hr',
  'sl',
  'da',
  'sv',
  'fi',
  'el',
  'hu',
] as const;

function flat(value: unknown, path = '', out: Record<string, string> = {}) {
  for (const [key, inner] of Object.entries(value as object)) {
    const at = path ? `${path}.${key}` : key;
    if (typeof inner === 'string') out[at] = inner;
    else flat(inner, at, out);
  }
  return out;
}
const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
const publicFile = (name: string) => readFileSync(join(__dirname, '../public', name), 'utf8');

// Texts of the salon dashboard, which opens in English on the client-only languages.
const DASHBOARD_ONLY =
  /^(salonCountry|daySummary|reservation|reminders(?!\.success)|happyHours|reviewsCabinet|team|products|wishes|salonProfile(?!\.portfolio))\.|^(appointment\.owedNotice|directory\.notOnMap|errors\.(PORTFOLIO_FULL|checkCalendar)|photos\.(add|hint|remove|staffAdd|uploading))$/;

for (const locale of NEW) {
  test(`${locale}: every client text is translated and keeps its placeholders`, () => {
    const pl = flat(DICTIONARIES.pl);
    const en = flat(DICTIONARIES.en);
    const mine = flat(DICTIONARIES[locale]);
    const [tr, sq] = [flat(DICTIONARIES.tr), flat(DICTIONARIES.sq)];
    expect(Object.keys(mine).sort()).toEqual(Object.keys(pl).sort());

    const wrong = Object.keys(pl).filter(
      (key) => placeholders(mine[key]!).join() !== placeholders(pl[key]!).join(),
    );
    expect(wrong).toEqual([]);

    // Turkish and Albanian show which texts clients see. The same word as in English is fine
    // ("E-mail", "Massage"), a sentence is not.
    const english = Object.keys(en).filter(
      (key) =>
        (tr[key] !== en[key] || sq[key] !== en[key]) &&
        !DASHBOARD_ONLY.test(key) &&
        mine[key] === en[key] &&
        en[key]!.trim().split(/\s+/).length > 2,
    );
    expect(english).toEqual([]);

    const picks = masterPicksWords[locale];
    expect(Object.keys(picks)).toEqual(Object.keys(masterPicksWords.pl));
    expect(picks.title).toContain('{staff}');
  });
}

test('a client text has no letters of another language', () => {
  for (const locale of NEW) {
    const en = flat(DICTIONARIES.en);
    const texts = Object.entries(flat(DICTIONARIES[locale])).filter(([key, v]) => v !== en[key]);
    expect(texts.length).toBeGreaterThan(550);
    for (const [key, text] of texts)
      expect(text, `${locale} ${key}`).not.toMatch(
        locale === 'bg'
          ? /[łŁńćśźżіїєґыэё]/
          : locale === 'hr'
            ? /[\u0400-\u04ff]|[łŁńśźż]/
            : /[\u0400-\u04ff]|[łŁńćśźż]/,
      );
  }
});

test('the browser language picks each new language', () => {
  for (const locale of NEW) {
    expect(pickLocale(`${locale}-${locale.toUpperCase()},en;q=0.5`)).toBe(locale);
  }
  expect(pickLocale('pt-BR')).toBe('pt');
  expect(pickLocale('de-AT,de;q=0.9,en;q=0.8')).toBe('de');
  expect(DASHBOARD_LOCALES).toEqual(['pl', 'uk', 'ru', 'en']);
});

test('the files outside the dictionaries know every language', () => {
  const config = readFileSync(join(__dirname, '../next.config.ts'), 'utf8');
  expect(config).toContain(`'${LOCALES.join('|')}'`);
  const embed = publicFile('embed.js');
  for (const locale of LOCALES) {
    expect(embed).toMatch(new RegExp(`\\n    ${locale}: \\{ book: '.+', close: '.+' \\}`));
    expect(JSON.parse(publicFile(`manifests/visits-${locale}.webmanifest`))).toMatchObject({
      lang: locale,
      start_url: `/${locale}/c`,
      name: expect.stringMatching(/^VIBNI · ./),
      short_name: DICTIONARIES[locale].visits.appName,
    });
  }
  for (const locale of NEW) expect(publicFile('offline.html')).toContain(`        ${locale}: [`);
});

test.describe('in the browser', () => {
  test.use({ viewport: { width: 320, height: 720 } });
  const signedOut = (page: Page) =>
    page.route('**/v1/client/**', (r) =>
      r.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED' } } }),
    );
  /** A salon catalogue with nothing in it. */
  const emptyCatalogue = (page: Page) =>
    page.route('**/v1/public/locations?*', (r) =>
      r.fulfill({
        json: {
          items: [],
          total: 0,
          page: 1,
          pageCount: 1,
          openNowCount: 0,
          specialtyCounts: {},
          languageCounts: {},
        },
      }),
    );

  test('the list of languages fits 320 px and is easy to tap', async ({ page }) => {
    await signedOut(page);
    await emptyCatalogue(page);
    for (const path of ['', '/c', '/salons']) {
      await page.goto('/de' + path);
      await page.locator('.lang-menu summary').click();
      const links = page.locator('.lang-menu__list a');
      await expect(links).toHaveCount(LOCALES.length);
      for (const link of await links.all()) {
        const box = (await link.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(320);
      }
      await page.getByRole('link', { name: 'LT', exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/lt${path}$`));
      await expect(page.locator('html')).toHaveAttribute('lang', 'lt');
    }
  });

  for (const locale of NEW) {
    const t = DICTIONARIES[locale];

    test(`${locale}: home, catalogue, sign-in and booking fit 320 px`, async ({ page }) => {
      await mockBookingSteps(page);
      const judge = async (what: string) =>
        expect(await layoutProblems(page), `${locale} ${what}`).toEqual([]);

      await page.goto(`/${locale}/b/studio-nz`);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await page.getByTestId('salon-more').locator('summary').first().click();
      await judge('salon');
      await page.goto(`/${locale}/b/studio-nz?service=aaaaaaaa-aaaa-4444-8888-aaaaaaaaaaaa`);
      await page.getByRole('button', { name: /Ola/ }).click();
      await page.getByText('11:00', { exact: true }).click();
      await expect(page.getByText(t.booking.termsRequired)).toHaveCount(0);
      await expect(page.getByText(t.legal.acceptTerms)).toBeVisible();
      await judge('details');

      await signedOut(page);
      await emptyCatalogue(page);
      for (const [path, see] of [
        ['', t.clientNav.homeTitle],
        ['/salons', t.directory.title],
        ['/c', t.visits.title],
      ] as const) {
        await page.goto(`/${locale}${path}`);
        await expect(page.getByRole('heading', { name: see }).first()).toBeVisible();
        await judge(path || 'home');
      }
    });

    test(`${locale}: a visit opened by its link`, async ({ page }) => {
      const path = '**/v1/public/appointments/eu';
      await page.route(path + '/**', (r) =>
        r.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } }),
      );
      await page.route(path, (r) =>
        r.fulfill({
          json: {
            id: 'visit',
            status: 'confirmed',
            date: '2027-01-12',
            time: '10:35',
            start: '2027-01-12T09:35:00.000Z',
            end: '2027-01-12T10:55:00.000Z',
            timezone: 'Europe/Vilnius',
            currency: 'EUR',
            service: { id: 's', name: 'Haircut', durationMinutes: 80, priceGrosze: 2000 },
            staff: { id: 'ola', displayName: 'Ola' },
            salon: {
              slug: 'studio',
              name: 'Studio',
              addressLine: 'Gedimino 1',
              city: 'Vilnius',
              postalCode: '01103',
              phone: null,
            },
            changeableUntil: '2027-01-12T07:35:00.000Z',
            canChange: true,
            awaitingApproval: false,
            wishes: { mood: null, drink: null, note: null },
            wishQuestions: { mood: false, note: false, drinks: [] },
            canChangeWishes: false,
            coupons: [],
            discountGrosze: 0,
          },
        }),
      );
      await page.goto(`/${locale}/m/eu`);
      await expect(page.getByText(t.manage.title, { exact: true })).toBeVisible();
      await expect(page.getByText(/20(,00)?\s*(€|EUR)|€\s*20/).first()).toBeVisible();
      await page.getByRole('button', { name: t.manage.cancel }).click();
      await expect(page.getByRole('button', { name: t.manage.confirmCancel })).toBeVisible();
      expect(await layoutProblems(page)).toEqual([]);
    });
  }

  test('search engines and the salon’s own site get every language', async ({ request }) => {
    const html = await (await request.get('/de/salons')).text();
    for (const tag of ['lt-LT', 'de-DE', 'fr-FR', 'es-ES', 'it-IT', 'pt-PT', 'pl-PL', 'x-default'])
      expect(html.toLowerCase()).toContain(`hreflang="${tag.toLowerCase()}"`);
    expect(html).toContain(DICTIONARIES.de.seo.catalogTitle);
    const sitemap = await (await request.get('/sitemap.xml')).text();
    for (const locale of NEW) {
      expect(sitemap).toContain(`/${locale}/salons</loc>`);
      // The booking page may stand in another site's frame, nothing else may.
      const framed = (await request.get(`/${locale}/b/studio`)).headers();
      expect(framed['x-frame-options']).toBeUndefined();
      expect(framed['content-security-policy']).toBe('frame-ancestors *');
      const login = (await request.get(`/${locale}/login`)).headers();
      expect(login['x-frame-options']).toBe('DENY');
      const short = await request.get('/s/Studio?embed=1', {
        headers: { 'Accept-Language': `${locale}-${locale.toUpperCase()}` },
        maxRedirects: 0,
      });
      expect(short.headers().location).toMatch(new RegExp(`/${locale}/b/studio\\?embed=1$`));
    }
  });

  test('the offline page speaks the language of the page that did not open', async ({ page }) => {
    await page.route('**/fr/salons', (r) =>
      r.fulfill({ contentType: 'text/html', body: publicFile('offline.html') }),
    );
    await page.goto('/fr/salons');
    await expect(page.getByRole('heading')).toHaveText('Pas de connexion');
    await expect(page.locator('p')).toHaveCount(1);
    await expect(page.getByRole('button')).toHaveText('Réessayer');
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  });
});
