import { expect, test, type Locator, type Page } from '@playwright/test';
import type {
  ClientAppointment,
  ClientLoyaltyCard,
  ClientVoucher,
} from '../../mobile-client/src/api';
import { DICTIONARIES, LANGUAGE_NAMES, LOCALES } from '../../mobile-client/src/i18n';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { visitCardWords } from '../../mobile-client/src/screens/visitCardWords';
import { walletWords } from '../../mobile-client/src/screens/walletWords';
import { marketText } from '../../mobile-client/src/shop';
import { openClientTab } from './client-tabs';
import {
  mockClientMarket,
  mockEmptyBasket,
  mockMarketCountries,
  recentMarketSalons,
  salonStock,
} from './market-fixture';
import { serveApp } from './mobile-app';

/**
 * Lithuanian, German, French, Spanish, Italian and Portuguese on the narrowest phone: the app
 * starts in the phone's language, no screen keeps Polish words and no label is cut or broken.
 * LANG_SHOTS=<folder> also saves pictures of the screens; they are not kept in git.
 */
const phones = {
  lt: 'lt-LT',
  de: 'de-AT',
  fr: 'fr-BE',
  es: 'es-ES',
  it: 'it-IT',
  pt: 'pt-PT',
  lv: 'lv-LV',
  et: 'et-EE',
  cs: 'cs-CZ',
  sk: 'sk-SK',
  nl: 'nl-NL',
  ro: 'ro-RO',
  bg: 'bg-BG',
  hr: 'hr-HR',
  sl: 'sl-SI',
  da: 'da-DK',
  sv: 'sv-SE',
  fi: 'fi-FI',
  el: 'el-GR',
  hu: 'hu-HU',
} as const;
type NewLocale = keyof typeof phones;

const salon = {
  slug: 'studio-nova',
  name: 'Studio Nova',
  addressLine: 'Prosta 1',
  city: 'Warszawa',
  postalCode: '00-001',
  state: null,
  phone: '+48600100200',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
};
const service = {
  id: 'cut',
  name: 'Classic',
  durationMinutes: 75,
  priceGrosze: 8000,
  priceFromGrosze: 8000,
  priceToGrosze: 12000,
};
const staff = {
  id: 'ola',
  displayName: 'Ola',
  serviceIds: ['cut'],
  prices: [],
  specialties: ['barber'],
  languages: ['pl', 'en'],
  rating: 4.9,
  reviewCount: 2,
};
const slot = {
  date: '2026-12-05',
  time: '10:00',
  start: '2026-12-05T09:00:00Z',
  staffIds: ['ola'],
  discountPercent: null,
};
const upcoming: ClientAppointment = {
  ...slot,
  id: 'next',
  salon,
  service,
  staff,
  timezone: salon.timezone,
  currency: salon.currency,
  status: 'confirmed',
  end: '2026-12-05T10:15:00Z',
  changeableUntil: '2026-12-04T09:00:00Z',
  canChange: true,
  awaitingApproval: false,
  wishQuestions: { mood: true, drinks: ['tea'], note: true },
  canChangeWishes: true,
  wishes: { mood: null, drink: null, note: null },
  bookAgain: { slug: salon.slug, serviceId: service.id, staffId: staff.id },
  coupons: [],
  discountGrosze: 0,
  canRate: false,
};
const past: ClientAppointment = {
  ...upcoming,
  id: 'done',
  date: '2026-12-01',
  time: '12:00',
  start: '2026-12-01T11:00:00Z',
  end: '2026-12-01T12:15:00Z',
  status: 'completed',
  canChange: false,
  canChangeWishes: false,
  canRate: true,
};
const loyalty = {
  organization: { id: 'nova', name: salon.name },
  bookingSlug: salon.slug,
  enabled: true,
  mode: 'points',
  currency: 'PLN',
  balance: 12,
  lifetimeEarned: 65,
  earning: {
    cashbackPercent: 7,
    stampsPerVisit: 1,
    pointsPerUnit: 0,
    spendUnitGrosze: 10000,
    minSpendGrosze: 0,
    pointsValidityDays: 21,
  },
  spending: { percent: 40, minimumBalance: 25, missing: 13, partly: true },
  next: null,
  rewards: [],
  tier: null,
  history: [
    {
      id: 'h1',
      type: 'earn',
      points: 12,
      balanceAfter: 12,
      serviceName: null,
      expiresAt: '2026-12-22T10:00:00Z',
      createdAt: '2026-12-01T12:20:00Z',
    },
  ],
  bonuses: [],
  coupons: [],
} satisfies ClientLoyaltyCard;
const voucher = {
  id: 'g1',
  salonName: salon.name,
  code: 'ABCD2X9K',
  amountGrosze: 30000,
  balanceGrosze: 20000,
  currency: 'PLN',
  validUntil: '2027-12-27',
  status: 'active',
  soldDate: '2026-12-01',
  orderId: null,
  gift: null,
  canGive: false,
  uses: [{ id: 'u1', date: '2026-12-01', amountGrosze: 10000, serviceName: null }],
} satisfies ClientVoucher;
const product = {
  id: 'serum',
  name: 'Serum Nova',
  brand: 'Nova',
  category: 'hair_care',
  photoId: null,
  priceGrosze: 4900,
  available: true,
};

async function prepare(page: Page, locale: NewLocale) {
  await page.clock.setFixedTime(new Date('2026-12-03T08:00:00Z'));
  const client = '**/v1/client';
  const base = '**/v1/public/locations/' + salon.slug;
  const reply = (path: string, json: unknown) => page.route(path, (r) => r.fulfill({ json }));
  const card = {
    ...salon,
    languages: ['pl', 'en'],
    todayHours: [],
    rating: { average: 4.9, count: 2 },
    priceFromGrosze: 8000,
    distanceKm: null,
  };
  await reply('**/v1/**', { items: [] });
  await reply('**/v1/public/locations?**', {
    items: [card],
    total: 1,
    page: 1,
    pageCount: 1,
    openNowCount: 1,
    languageCounts: { pl: 1, en: 1 },
    specialtyCounts: { barber: 1 },
  });
  await reply(base, {
    ...card,
    todayHours: { date: '2026-12-03', intervals: [{ opensAt: '09:00', closesAt: '19:00' }] },
    openingHours: [1, 2, 3, 4, 5].map((weekday) => ({
      weekday,
      opensAt: '09:00',
      closesAt: '19:00',
    })),
    categories: [],
    services: [service],
    staff: [staff],
    photos: [],
    loyaltyEnabled: true,
  });
  await reply(base + '/free-today', { staffIds: ['ola'] });
  await reply(base + '/reviews*', {
    enabled: true,
    count: 2,
    average: 4.9,
    stars: [0, 0, 0, 0, 2],
    staff: [],
    items: [],
    nextBefore: null,
  });
  await reply(base + '/availability?*', { slots: [slot] });
  await reply(base + '/products*', salonStock([product]));
  await reply(base + '/holds', {
    ...slot,
    holdId: 'hold',
    holdToken: 'test',
    expiresAt: '2026-12-03T08:10:00Z',
    serviceName: service.name,
    staffName: staff.displayName,
    priceGrosze: 8000,
    currency: 'PLN',
  });
  await reply(client + '/holds/hold/bonus', { availableGrosze: 0 });
  const email = 'alex@example.test';
  await reply(client + '/me', { id: 'alex', email, locale });
  await reply(client + '/me/contact', { name: 'Alex', phone: '+48600100200', email });
  await reply(client + '/me/summary', {
    completed: 2,
    salons: 1,
    firstVisitAt: past.start,
    spent: [{ currency: 'PLN', grosze: 16000 }],
  });
  await page.route(client + '/holds/hold/confirm', (r) => {
    expect(r.request().postDataJSON()).toMatchObject({ locale });
    return r.fulfill({ json: { manageToken: 'test', appointment: upcoming } });
  });
  await page.route(client + '/appointments?scope=*', (r) => {
    const scope = new URL(r.request().url()).searchParams.get('scope');
    return r.fulfill({ json: { items: [scope === 'past' ? past : upcoming] } });
  });
  const visit = client + '/appointments/';
  await reply(visit + upcoming.id, upcoming);
  await reply(visit + past.id, past);
  await reply(visit + '*/photos', { items: [], deleteAfter: null });
  await reply(visit + '*/coupons', { applied: [], available: [], tier: null });
  await reply(visit + '*/products', {
    canChange: false,
    currency: 'PLN',
    available: [],
    reservations: [],
    totalGrosze: 0,
  });
  await reply(visit + past.id + '/products/used', {
    products: [],
    nextVisit: null,
    currency: 'PLN',
    rebook: past.bookAgain,
  });
  await reply(visit + past.id + '/review', { canReview: true, reviewUntil: null, review: null });
  await reply(client + '/loyalty', { items: [loyalty] });
  await reply(client + '/gift-vouchers', { items: [voucher], orders: [] });
  await reply(client + '/shop/orders', { orders: [] });
  await mockClientMarket(page, 'test-session');
  await mockMarketCountries(page);
  await mockEmptyBasket(page);
  await recentMarketSalons(page, salon);
}

const texts = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : Object.values(value ?? {}).flatMap(texts);
const words = (locale: (typeof LOCALES)[number]) =>
  texts([
    DICTIONARIES[locale],
    marketText[locale],
    visitCopy[locale],
    homeWords(locale),
    walletWords[locale],
    visitCardWords[locale],
  ]).map((text) => text.trim());

/** Everything painted on the screen: foreign words, cut labels and words broken in the middle. */
async function problems(page: Page, locale: NewLocale) {
  const own = new Set(words(locale));
  const foreign = LOCALES.filter((other) => other !== locale)
    .flatMap(words)
    .filter((text) => text.length > 3 && !own.has(text));
  return page.evaluate(
    ({ foreign, locale, names }) => {
      const found = new Set<string>();
      const forbidden = new Set(foreign);
      const letters =
        locale === 'bg'
          ? /[ąćęłńśźżіїєґыэё]/iu
          : locale === 'lt'
            ? /[ćłńśźż]|\p{Script=Cyrillic}/iu
            : locale === 'hr'
              ? /[ąęłńśźż]|\p{Script=Cyrillic}/iu
              : /[ąćęłńśźż]|\p{Script=Cyrillic}/iu;
      const check = (original: string) => {
        if (names.some((name) => original.endsWith(name))) return;
        // The złoty is written "zł" in every language.
        const text = original.replace(/(\d\s)zł/gu, '$1');
        if (forbidden.has(text) || letters.test(text) || /\{\w+\}|undefined|NaN/.test(text))
          found.add('language: ' + text);
      };
      if (document.documentElement.scrollWidth > innerWidth) found.add('the page scrolls sideways');
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const element = node.parentElement!;
        const text = node.textContent?.trim() ?? '';
        if (!text || ['STYLE', 'SCRIPT', 'NOSCRIPT'].includes(element.tagName)) continue;
        if (!element.checkVisibility({ visibilityProperty: true })) continue;
        check(text);
        const edge = element.getBoundingClientRect();
        const area = { left: edge.left, right: edge.right, top: edge.top, bottom: edge.bottom };
        let scrolls = false;
        let rolls = false;
        for (let up = element.parentElement; up; up = up.parentElement) {
          const css = getComputedStyle(up);
          const box = up.getBoundingClientRect();
          if (/auto|scroll/.test(css.overflowX) && up.scrollWidth > up.clientWidth) scrolls = true;
          if (/auto|scroll/.test(css.overflowY) && up.scrollHeight > up.clientHeight) rolls = true;
          if (!scrolls && /hidden|clip/.test(css.overflowX)) {
            area.left = Math.max(area.left, box.left);
            area.right = Math.min(area.right, box.right);
          }
          if (!rolls && /hidden|clip/.test(css.overflowY)) {
            area.top = Math.max(area.top, box.top);
            area.bottom = Math.min(area.bottom, box.bottom);
          }
        }
        if (!scrolls) {
          area.left = Math.max(area.left, 0);
          area.right = Math.min(area.right, innerWidth);
        }
        for (const word of node.textContent!.matchAll(/[^\s\-–/]+/g)) {
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          const lines = [...range.getClientRects()];
          if (
            lines.some(
              (line) =>
                line.left < area.left - 1 ||
                line.right > area.right + 1 ||
                line.top < area.top - 1 ||
                line.bottom > area.bottom + 1,
            )
          )
            found.add('cut: ' + text);
          if (new Set(lines.map((line) => Math.round(line.top))).size > 1)
            found.add(`broken word "${word[0]}": ` + text);
        }
      }
      for (const element of document.querySelectorAll('[aria-label], [placeholder]'))
        if (element.checkVisibility())
          for (const name of ['aria-label', 'placeholder'])
            check(element.getAttribute(name)?.trim() ?? '');
      const pen = document.createElement('canvas').getContext('2d')!;
      for (const input of document.querySelectorAll<HTMLInputElement>('input[placeholder]')) {
        if (!input.checkVisibility()) continue;
        const css = getComputedStyle(input);
        pen.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
        const room = input.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
        if (pen.measureText(input.placeholder).width > room + 1)
          found.add('cut: ' + input.placeholder);
      }
      return [...found];
    },
    { foreign, locale, names: Object.values(LANGUAGE_NAMES) },
  );
}

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const locale of Object.keys(phones) as NewLocale[]) {
  test.describe(locale, () => {
    test.use({
      locale: phones[locale],
      viewport: { width: 320, height: 844 },
      isMobile: true,
      hasTouch: true,
    });

    test('catalog, salon, booking, visits, Market, wallet and profile', async ({ page }) => {
      test.setTimeout(120_000);
      const t = DICTIONARIES[locale];
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      const tab = (name: string) => page.getByRole('tab', { name, exact: true });
      const found: string[] = [];
      const screen = async (name: string, ready: Locator) => {
        await expect(ready.first()).toBeVisible();
        if (process.env.LANG_SHOTS)
          await page.screenshot({
            path: `${process.env.LANG_SHOTS}/lang-client-${locale}-${name}.png`,
          });
        found.push(...(await problems(page, locale)).map((problem) => `${name} | ${problem}`));
      };

      await prepare(page, locale);
      // The first launch, before signing in: only the phone says which language to use.
      await page.goto(app.url);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await screen('home', page.getByText(homeWords(locale).search, { exact: true }));
      await openClientTab(page, 'visits');
      await button(t.signIn.confirm).click();
      await screen('sign-in', page.getByRole('textbox', { name: t.signIn.email, exact: true }));

      await page.evaluate(() => localStorage.setItem('beauty.client.session', 'test-session'));
      await page.goto(app.url);
      await screen('home-signed-in', page.getByText(homeWords(locale).search, { exact: true }));
      await button(homeWords(locale).search).click();
      const open = page
        .getByRole('article', { name: salon.name })
        .getByRole('button', { name: t.catalog.open });
      await screen('catalog', open);
      await open.click();
      await screen('salon', button(t.salon.book));
      await button(t.salon.book).click();
      await screen('service', button(/^Classic,/));
      await button(/^Classic,/).click();
      await screen('time', button(/^10:00/));
      await button(/^10:00/).click();
      await screen('confirm', button(t.book.reserve));
      await button(t.book.reserve).click();
      await screen('booked', page.getByRole('heading', { name: t.book.doneTitle, exact: true }));
      await button(t.book.toVisits).click();

      const next = button('10:00 Classic, ' + salon.name);
      await screen('visits', next);
      // The month stands alone under the day; Lithuanian formatting alone gives "12" here.
      await expect(next).not.toContainText('12');
      await next.click();
      await screen('visit', button(t.visit.move));
      await button(t.visit.move).click();
      await screen('move', page.getByText(t.visit.moveTitle, { exact: true }));
      await button(t.visit.back).first().click();
      await tab(visitCopy[locale].pastTab).click();
      await button('12:00 Classic, ' + salon.name).click();
      await screen('past-visit', page.getByRole('radio').first());
      await button(t.visit.back).first().click();

      await openClientTab(page, 'market');
      await screen('market', page.getByText(product.name, { exact: true }));
      await button(new RegExp(product.name)).first().click();
      await screen('product', page.getByRole('heading', { name: product.name }));
      await page.goto(app.url);

      await openClientTab(page, 'profile');
      await screen('profile', button(t.visits.signOut));
      await tab(t.bonuses.tab).click();
      await screen('wallet', tab(walletWords[locale].bonuses));
      await tab(walletWords[locale].vouchers).click();
      await screen('wallet-vouchers', page.getByText('•••• 2X9K'));
      await button(t.visits.profile).click();
      await page.getByRole('button', { name: new RegExp('^' + t.language) }).click();
      const picker = page.getByRole('group', { name: t.language, exact: true });
      for (const other of LOCALES)
        await expect(picker.getByText(LANGUAGE_NAMES[other])).toBeVisible();
      await screen('languages', picker);

      // Choosing another of the new languages changes the app and is saved for the client.
      const other = locale === 'pt' ? 'lt' : 'pt';
      const saved = page.waitForRequest(
        (r) => r.method() === 'PATCH' && r.url().endsWith('/v1/client/me'),
      );
      await picker.getByRole('button', { name: LANGUAGE_NAMES[other], exact: true }).click();
      expect((await saved).postDataJSON()).toEqual({ locale: other });
      await expect(page.locator('html')).toHaveAttribute('lang', other);
      await expect(button(DICTIONARIES[other].visits.signOut)).toBeVisible();

      expect(found).toEqual([]);
    });
  });
}
