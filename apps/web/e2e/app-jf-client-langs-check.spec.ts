import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import {
  mockClientMarket,
  mockEmptyBasket,
  mockMarketCountries,
  salonStock,
} from './market-fixture';
import { expect, test, type Page, type Locator } from '@playwright/test';
import type { ClientAppointment } from '../../mobile-client/src/api';
import { marketText } from '../../mobile-client/src/shop';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { auditLocales, enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

type Locale = (typeof auditLocales)[number];
const email = 'alex@example.test';
const salon = {
  slug: 'studio-jf',
  name: 'Studio JF',
  addressLine: 'Prosta 1',
  city: 'Warszawa',
  postalCode: '00-001',
  state: null,
  phone: null,
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
};
const service = {
  id: 'cut',
  name: 'Classic',
  durationMinutes: 45,
  priceGrosze: 8000,
  priceFromGrosze: 8000,
  priceToGrosze: 8000,
};
const staff = {
  id: 'ola',
  displayName: 'Ola',
  serviceIds: ['cut'],
  prices: [],
  specialties: [],
  languages: [],
  rating: null,
  reviewCount: 0,
};
const slot = {
  date: '2026-12-05',
  time: '10:00',
  start: '2026-12-05T09:00:00Z',
  staffIds: ['ola'],
  discountPercent: null,
};
const later = { ...slot, date: '2026-12-06', time: '11:00', start: '2026-12-06T10:00:00Z' };

async function prepare(page: Page, locale: Locale) {
  await page.clock.setFixedTime(new Date('2026-12-03T08:00:00Z'));
  const client = '**/v1/client';
  const base = '**/v1/public/locations/' + salon.slug;
  const reply = (path: string, json: unknown) => page.route(path, (r) => r.fulfill({ json }));
  const card = {
    ...salon,
    languages: [],
    todayHours: [],
    rating: null,
    priceFromGrosze: 8000,
    distanceKm: null,
  };
  await page.route('**/v1/public/locations?**', (r) => {
    const items = new URL(r.request().url()).searchParams.has('nearSalon') ? [] : [card];
    return r.fulfill({
      json: {
        items,
        total: items.length,
        page: 1,
        pageCount: items.length,
        openNowCount: 0,
        languageCounts: {},
        specialtyCounts: {},
      },
    });
  });
  await reply(base, {
    ...card,
    todayHours: { date: '2026-12-03', intervals: [] },
    openingHours: [],
    categories: [],
    services: [service],
    staff: [staff],
    photos: [],
  });
  await reply(base + '/free-today', { staffIds: [] });
  await reply(base + '/reviews', {
    enabled: true,
    count: 0,
    average: null,
    stars: [0, 0, 0, 0, 0],
    staff: [],
    items: [],
    nextBefore: null,
  });
  const initial: ClientAppointment = {
    ...slot,
    id: 'jf-booked',
    salon,
    service,
    staff,
    timezone: salon.timezone,
    currency: salon.currency,
    status: 'confirmed',
    end: '2026-12-05T09:45:00Z',
    changeableUntil: '2026-12-04T09:00:00Z',
    canChange: true,
    awaitingApproval: false,
    wishQuestions: { mood: false, drinks: [], note: false },
    canChangeWishes: false,
    wishes: { mood: null, drink: null, note: null },
    bookAgain: { slug: salon.slug, serviceId: service.id, staffId: staff.id },
    coupons: [],
    discountGrosze: 0,
    canRate: false,
  };
  const past: ClientAppointment = {
    ...initial,
    id: 'jf-completed',
    date: '2026-12-01',
    time: '12:00',
    start: '2026-12-01T11:00:00Z',
    end: '2026-12-01T11:45:00Z',
    status: 'completed',
    canChange: false,
    canRate: true,
  };
  let booked: ClientAppointment | undefined;
  await page.route(base + '/availability?*', (r) =>
    r.fulfill({ json: { slots: [booked ? later : slot] } }),
  );
  await reply(base + '/holds', {
    ...slot,
    holdId: 'jf-hold',
    holdToken: 'test',
    expiresAt: '2026-12-03T08:10:00Z',
    serviceName: service.name,
    staffName: staff.displayName,
    priceGrosze: 8000,
    currency: 'PLN',
  });
  await reply(client + '/me/contact', { name: null, phone: null, email });
  await page.route(base + '/booking-events', (r) => r.fulfill({ status: 204 }));
  await reply(base + '/nearest-time', { today: '2026-12-03', currency: 'PLN', nearest: null });
  // A guest: the details go with the request for a code, and the code books and signs in.
  await page.route('**/v1/public/holds/jf-hold/code', (r) => {
    expect(r.request().postDataJSON()).toMatchObject({
      name: 'Alex',
      phone: '+48600100200',
      email,
      acceptTerms: true,
    });
    return r.fulfill({ json: { codeExpiresAt: '2026-12-03T08:10:00Z' } });
  });
  await page.route('**/v1/public/holds/jf-hold/confirm', (r) => {
    expect(r.request().postDataJSON()).toMatchObject({ code: '654321', signIn: true });
    booked = initial;
    return r.fulfill({
      json: {
        manageToken: 'test',
        appointment: booked,
        session: {
          person: { id: 'alex', email, locale },
          token: 'test-session',
          expiresAt: '2026-12-10T08:00:00Z',
        },
      },
    });
  });
  await mockClientMarket(page, 'test-session');
  await mockMarketCountries(page);
  await reply(client + '/waitlist', { items: [] });
  await reply(client + '/me/summary', {
    completed: 1,
    salons: 1,
    firstVisitAt: past.start,
    spent: [],
  });
  await page.route(client + '/appointments?scope=*', (r) => {
    const history = new URL(r.request().url()).searchParams.get('scope') === 'past';
    const items = history
      ? [past, ...(booked?.status === 'cancelled' ? [booked] : [])]
      : booked?.status === 'confirmed'
        ? [booked]
        : [];
    return r.fulfill({ json: { items } });
  });
  const detail = client + '/appointments/';
  await page.route(detail + initial.id, (r) => r.fulfill({ json: booked }));
  await page.route(detail + initial.id + '/reschedule', (r) => {
    expect(r.request().postDataJSON()).toMatchObject({ start: later.start });
    booked = { ...initial, ...later, end: '2026-12-06T10:45:00Z' };
    return r.fulfill({ json: booked });
  });
  await page.route(detail + initial.id + '/cancel', (r) => {
    expect(booked?.start).toBe(later.start);
    booked = { ...booked!, status: 'cancelled', canChange: false };
    return r.fulfill({ json: booked });
  });
  await reply(detail + past.id, past);
  await reply(detail + '*/photos', { items: [], deleteAfter: null });
  await reply(detail + '*/coupons', { applied: [], available: [], tier: null });
  await reply(detail + '*/products', {
    canChange: false,
    currency: 'PLN',
    available: [],
    reservations: [],
    totalGrosze: 0,
  });
  await reply(detail + past.id + '/products/used', {
    products: [],
    nextVisit: null,
    currency: 'PLN',
    rebook: past.bookAgain,
  });
  await page.route(detail + past.id + '/review', (r) => {
    const review = r.request().method() === 'POST' ? r.request().postDataJSON() : null;
    if (review) expect(review.rating).toBe(4);
    return r.fulfill({ json: { canReview: true, reviewUntil: null, review } });
  });
  await reply('**/v1/public/locations/' + salon.slug + '/products', salonStock([]));
  await reply('**/v1/public/shop/products?*', { products: [] });
  await reply('**/v1/client/favorites', { items: [] });
  await reply('**/v1/client/market/favorites', { ids: [] });
  await reply('**/v1/client/favorite-specialists', { items: [] });
}

function entries(value: object, prefix = ''): [string, string][] {
  return Object.entries(value).flatMap(([key, child]) => {
    const path = prefix ? prefix + '.' + key : key;
    return typeof child === 'string'
      ? [[path, child] as [string, string]]
      : child && typeof child === 'object'
        ? entries(child, path)
        : [];
  });
}

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
for (const locale of auditLocales) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });
    test('client signs in, books, moves and cancels, reviews a completed visit and opens shop', async ({
      page,
    }, info) => {
      const t = DICTIONARIES[locale],
        b = t.book;
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      const field = (name: string) => page.getByRole('textbox', { name, exact: true });
      const heading = (name: string) => page.getByRole('heading', { name, exact: true });
      const texts = (lang: Locale) => [
        ...entries(DICTIONARIES[lang]).map(([, value]) => value),
        ...Object.values(marketText[lang]),
      ];
      const translations = new Set(texts(locale));
      const foreign = auditLocales
        .flatMap(texts)
        .filter((value) => value.length > 3 && !translations.has(value));
      const keys = entries(t)
        .map(([key]) => key)
        .filter((key) => key.includes('.'));
      const findings: string[] = [];
      async function screen(stage: string, ready: Locator) {
        await expect(ready).toBeVisible();
        const issues = await languageAudit.evaluate(({ forbidden, paths }) => {
          const issues = new Set<string>();
          function checkLanguage(text: string) {
            if (
              forbidden.has(text) ||
              (text.match(/[a-zA-Z_]\w*(?:\.\w+)+/g) ?? []).some((token) => paths.has(token))
            )
              issues.add('language ' + text);
          }
          if (document.documentElement.scrollWidth > 320) issues.add('page overflows');
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          const range = document.createRange();
          while (walker.nextNode()) {
            const node = walker.currentNode,
              el = node.parentElement!;
            if (!el.checkVisibility() || ['STYLE', 'SCRIPT'].includes(el.tagName)) continue;
            const text = node.textContent?.trim() ?? '';
            if (!text) continue;
            checkLanguage(text);
            const box = el.getBoundingClientRect();
            // Rows of chips scroll horizontally. Their text still has to fit inside each chip.
            let left = box.left,
              right = box.right,
              top = box.top,
              bottom = box.bottom;
            let scrollX = false,
              scrollY = false;
            for (let parent = el.parentElement; parent; parent = parent.parentElement) {
              const css = getComputedStyle(parent),
                bounds = parent.getBoundingClientRect();
              if (/^(auto|scroll)$/.test(css.overflowX) && parent.scrollWidth > parent.clientWidth)
                scrollX = true;
              if (
                /^(auto|scroll)$/.test(css.overflowY) &&
                parent.scrollHeight > parent.clientHeight
              )
                scrollY = true;
              if (!scrollX && ['hidden', 'clip'].includes(css.overflowX)) {
                left = Math.max(left, bounds.left);
                right = Math.min(right, bounds.right);
              }
              if (!scrollY && ['hidden', 'clip'].includes(css.overflowY)) {
                top = Math.max(top, bounds.top);
                bottom = Math.min(bottom, bounds.bottom);
              }
            }
            if (!scrollX) {
              left = Math.max(0, left);
              right = Math.min(innerWidth, right);
            }
            for (const match of node.textContent!.matchAll(/\S+/g)) {
              range.setStart(node, match.index);
              range.setEnd(node, match.index + match[0].length);
              if (
                [...range.getClientRects()].some(
                  (r) =>
                    r.left < left - 1 ||
                    r.right > right + 1 ||
                    r.top < top - 1 ||
                    r.bottom > bottom + 1,
                )
              ) {
                issues.add('clipping ' + text);
                break;
              }
            }
          }
          for (const el of document.querySelectorAll<HTMLElement>(
            'button,[role="button"],[role="tab"],[role="radio"],[role="checkbox"],input,textarea',
          )) {
            if (!el.checkVisibility()) continue;
            const name = el.getAttribute('aria-label') || el.innerText?.trim() || '';
            checkLanguage(name);
            const box = el.getBoundingClientRect();
            if (box.width < 44 || box.height < 44)
              issues.add(
                'target ' + name + ' ' + Math.round(box.width) + '×' + Math.round(box.height),
              );
          }
          return [...issues];
        });
        await Promise.all(
          (['button', 'tab', 'radio', 'checkbox', 'textbox', 'searchbox'] as const).map((role) =>
            expect(page.getByRole(role, { name: '', exact: true })).toHaveCount(0),
          ),
        );
        findings.push(...issues.map((issue) => stage + ' | ' + issue));
      }
      const unexpected: string[] = [];
      await page.route('**/v1/**', (route) => {
        unexpected.push(route.request().method() + ' ' + new URL(route.request().url()).pathname);
        return route.fulfill({ status: 404, json: {} });
      });
      await prepare(page, locale);
      await mockEmptyBasket(page);
      // No advice after this visit; the Market home has no personal blocks and the catalogue opens.
      await page.route('**/v1/client/appointments/jf-completed/products/picks', (route) =>
        route.fulfill({ status: 404, json: {} }),
      );
      await page.route(/\/v1\/public\/shop\/home(\?|$)/, (route) =>
        route.fulfill({ status: 404, json: {} }),
      );
      const orderReads: string[] = [];
      await page.route('**/v1/client/shop/orders', (route) => {
        const request = route.request();
        orderReads.push(request.method());
        expect(request.headers().authorization).toBe('Bearer test-session');
        expect(request.headers().accept).toBe('application/vnd.beauty.ticket+json');
        return route.fulfill({ json: { orders: [] } });
      });
      await page.goto(app.url);
      const languageAudit = await page.evaluateHandle(
        ({ foreign, keys }) => ({
          forbidden: new Set(foreign),
          paths: new Set(keys),
        }),
        { foreign, keys },
      );
      await enlargeText(page.getByText(homeWords(locale).search, { exact: true }));
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await button(homeWords(locale).search).click();
      const open = page
        .getByRole('article', { name: salon.name })
        .getByRole('button', { name: t.catalog.open });
      await screen('catalog', open);
      await open.click();
      await screen('salon', button(t.salon.book));
      await button(t.salon.book).click();
      const choice = button(/^Classic,/);
      await screen('service', choice);
      await choice.click();
      const time = button(/^10:00/);
      await screen('time', time);
      await time.click();
      await screen('contact', field(b.name));
      await field(b.name).fill('Alex');
      await field(b.phone).fill('600100200');
      await field(b.email).fill(email);
      await button(b.sendCode).click();
      await screen('booking code', field(b.codeTitle));
      await field(b.codeTitle).fill('654321');
      await screen('booked', heading(b.doneTitle));
      await button(b.toVisits).click();
      const upcoming = button('10:00 Classic, Studio JF');
      await expect(heading(t.visits.title)).toBeVisible();
      await screen('visits', upcoming);
      await upcoming.click();
      await screen('visit', button(t.visit.move));
      await button(t.visit.move).click();
      await screen('reschedule', button(later.time));
      await button(later.time).click();
      await screen('confirm move', button(t.visit.moveYes));
      await button(t.visit.moveYes).click();
      await expect(page.getByRole('status').filter({ hasText: t.visit.moved })).toBeVisible();
      await button(t.visit.cancel).click();
      await screen('confirm cancellation', button(t.visit.cancelYes));
      await button(t.visit.cancelYes).click();
      await screen('cancelled', page.getByRole('status').filter({ hasText: t.visit.cancelled }));
      await button(t.visit.back).click();
      await page.getByRole('tab', { name: visitCopy[locale].pastTab }).click();
      const previous = button('12:00 Classic, Studio JF');
      await screen('history', previous);
      await previous.click();
      const rating = page.getByRole('radio', { name: fill(t.review.outOf, { n: '4' }) });
      await screen('review', rating);
      await rating.click();
      await button(t.review.send).click();
      await screen('review sent', page.getByRole('status').filter({ hasText: t.review.thanks }));
      await button(t.visit.back).click();
      await page.getByRole('tab', { name: t.navigation.market, exact: true }).click();
      await expect(heading('Market')).toBeVisible();
      await screen('shop', page.getByText(t.shop.empty, { exact: true }));
      await info.attach('audit', { body: findings.join('\n'), contentType: 'text/plain' });
      await expect.poll(() => orderReads).toEqual(['GET']);
      // Without orders the Market home has no way to them.
      await expect(
        page.getByRole('button', { name: visitCopy[locale].ordersTab + ' (0)', exact: true }),
      ).toHaveCount(0);
      expect(unexpected).toEqual([]);
      expect(findings).toEqual([]);
    });
  });
}
