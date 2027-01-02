import { expect, type Locator, type Page, type Route } from '@playwright/test';
import type { Locale, VisitProducts } from '../../mobile-client/src/api';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { bookingProductsWords } from '../../mobile-client/src/screens/bookingProductsWords';
import { visitProductsWords } from '../../mobile-client/src/screens/visitProductsWords';
import { mockBookingSteps } from './booking-steps-fixture';

export const TOKEN = 'vf5-secret-token';
export const salonPhone = '+48 453 354 786';
export const product = {
  id: 'clay',
  name: 'London Grooming Clay',
  brand: 'London Grooming',
  priceGrosze: 12000,
  photoId: 'clay-photo' as string | null,
  available: true,
};

type Write = { path: string; key?: string; authorization?: string; body: unknown };
type Options = {
  locale?: Locale;
  products?: (typeof product)[];
  /** Pieces chosen while booking. */
  choose?: number;
  /** The salon runs out of the product before it is put aside. */
  refuseProducts?: boolean;
  canChange?: boolean;
  awaitingApproval?: boolean;
  /** The session is no longer accepted once the visit is booked. */
  guest?: boolean;
  /** Replaces answers before the app is opened. */
  setup?: () => Promise<void>;
  before?: () => Promise<void>;
  submit?: (button: Locator, step: 'hold' | 'confirm') => Promise<void>;
};

/**
 * Books a visit up to the last screen. The visit then lives in one small server: the signed-in
 * and the token addresses change the same visit, repeat an answer for the same key, and count
 * how many times something really changed.
 */
export async function bookVisit(page: Page, appUrl: string, options: Options = {}) {
  const { locale = 'pl', products = [product], choose = 0 } = options;
  const t = DICTIONARIES[locale];
  const { path, slot, service, staff } = await mockBookingSteps(page, '10:35', {
    mood: false,
    note: false,
    drinks: [],
  });
  const taken = { ...slot, time: '12:00', start: slot.date + 'T12:00:00+01:00' };
  const free = { ...slot, time: '13:15', start: slot.date + 'T13:15:00+01:00' };
  const person = { id: 'booking-client', email: 'anna@example.com', locale };
  const salon = {
    slug: 'studio-nz',
    name: 'GESTALT BARBERSHOP',
    addressLine: 'ul. Łopuszańska 57/U1',
    city: 'Warszawa',
    postalCode: '02-232',
    phone: salonPhone,
  };
  const server = {
    visit: {
      id: 'visit',
      status: 'confirmed',
      date: slot.date,
      time: slot.time,
      start: slot.date + 'T09:35:00.000Z',
      end: slot.date + 'T10:05:00.000Z',
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      service: { ...service, name: 'Włosy i broda' },
      staff: { id: staff.id, displayName: 'Alexandr' },
      salon,
      changeableUntil: slot.date + 'T08:35:00.000Z',
      canChange: options.canChange ?? true,
      awaitingApproval: options.awaitingApproval ?? false,
      wishes: { mood: null, drink: null, note: null },
      wishQuestions: { mood: false, note: false, drinks: [] },
      canChangeWishes: true,
      coupons: [],
      discountGrosze: 0,
    },
    slots: [taken, free],
    reservations: [] as VisitProducts['reservations'],
    writes: [] as Write[],
    /** Real changes of the visit: a repeated key does not count. */
    moves: 0,
    cancels: 0,
    sessionOver: false,
    /** The next answers to a change, before the server's own. */
    answers: [] as ((route: Route, apply: () => unknown) => Promise<void>)[],
  };
  const visitProducts = () => ({
    currency: 'PLN',
    canChange: true,
    reservations: server.reservations,
    available: products,
    totalGrosze: server.reservations.reduce((sum, r) => sum + r.totalGrosze, 0),
  });
  const seen = new Map<string, unknown>();

  async function handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const signedIn = url.pathname.startsWith('/v1/client/');
    const { authorization, 'idempotency-key': key } = request.headers();
    if (signedIn && server.sessionOver)
      return route.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED' } } });
    const rest = url.pathname.replace(/^\/v1\/(client|public)\/appointments\/[^/]+/, '');
    const method = request.method();
    if (method !== 'GET')
      server.writes.push({
        path: method + ' ' + url.pathname,
        key,
        authorization,
        body: request.postDataJSON(),
      });
    if (rest === '') return route.fulfill({ json: server.visit });
    if (rest.startsWith('/products')) {
      if (method === 'POST') {
        if (options.refuseProducts)
          return route.fulfill({ status: 409, json: { error: { code: 'OUT_OF_STOCK' } } });
        const { productId, quantity } = request.postDataJSON() as {
          productId: string;
          quantity: number;
        };
        const item = products.find((p) => p.id === productId)!;
        server.reservations = [
          ...server.reservations,
          {
            id: 'r' + server.writes.length,
            productId,
            name: item.name,
            photoId: item.photoId,
            quantity,
            unitPriceGrosze: item.priceGrosze,
            totalGrosze: item.priceGrosze * quantity,
            status: 'reserved',
            createdAt: slot.start,
          },
        ];
      } else if (method === 'DELETE') {
        server.reservations = server.reservations.filter((r) => !rest.endsWith('/' + r.id));
      }
      return route.fulfill({ json: visitProducts() });
    }
    const apply = () => {
      if (key && seen.has(key)) return seen.get(key);
      if (rest === '/cancel') {
        server.cancels++;
        server.visit = { ...server.visit, status: 'cancelled', canChange: false };
      } else {
        const { start } = request.postDataJSON() as { start: string };
        const next = server.slots.find((s) => s.start === start)!;
        server.moves++;
        server.visit = {
          ...server.visit,
          date: next.date,
          time: next.time,
          start: new Date(next.start).toISOString(),
        };
      }
      if (key) seen.set(key, server.visit);
      return server.visit;
    };
    const answer = server.answers.shift();
    return answer ? answer(route, apply) : route.fulfill({ json: apply() });
  }

  const base = '**/v1/public/locations/studio-nz';
  await page.route('**/v1/client/me', (r) => r.fulfill({ json: person }));
  await page.route('**/v1/client/me/contact', (r) =>
    r.fulfill({ json: { email: person.email, name: 'Anna Nowak', phone: '+48600100200' } }),
  );
  await page.route(base, (r) =>
    r.fulfill({
      json: {
        ...salon,
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        services: [server.visit.service],
        categories: [],
        staff: [
          { ...staff, displayName: 'Alexandr' },
          { ...staff, id: 'Jan', displayName: 'Jan' },
        ],
        wishQuestions: server.visit.wishQuestions,
      },
    }),
  );
  await page.route(base + '/availability?*', (r) =>
    r.fulfill({
      json: { slots: server.visit.time === slot.time ? [slot, ...server.slots] : server.slots },
    }),
  );
  await page.route(base + '/products', (r) =>
    r.fulfill({
      json: {
        currency: 'PLN',
        fulfillment: ['pickup_at_salon'],
        products: products.map((p) => ({ ...p, category: null, description: null })),
      },
    }),
  );
  await page.route(/\/v1\/client\/appointments\/visit(\/|$)/, handle);
  await page.route(new RegExp('/v1/public/appointments/' + TOKEN + '(/|$)'), handle);
  await page.route('**/v1/client/holds/nz/confirm', (r) => {
    server.sessionOver = options.guest ?? false;
    return r.fulfill({ json: { manageToken: TOKEN, appointment: server.visit } });
  });
  await page.addInitScript(() => {
    const opened: string[] = [];
    const shared: string[] = [];
    Object.assign(window, { opened, shared });
    window.open = (url) => {
      opened.push(String(url));
      return window;
    };
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async ({ text }: { text: string }) => void shared.push(text),
    });
  });

  const button = (name: string | RegExp) =>
    page.getByRole('button', { name, exact: typeof name === 'string' });
  await options.setup?.();
  await page.goto(appUrl + path.replace('/pl/', `/${locale}/`));
  await button(t.book.next).click();
  const submit = options.submit ?? ((button: Locator) => button.click());
  await submit(button('10:35'), 'hold');
  await expect(button(t.book.reserve)).toBeEnabled();
  if (choose) {
    // The products are a row of the summary until the client opens it.
    await page.getByTestId('summary-products').click();
    await button(bookingProductsWords[locale].buyMore).click();
    const picker = page.getByTestId('booking-product-picker');
    const add = picker.getByRole('button', {
      name: t.visitProducts.reserve + ': ' + products[0]!.name,
    });
    for (let i = 0; i < choose; i++) await add.click();
    await picker.getByRole('button', { name: visitProductsWords[locale].done }).click();
  }
  await options.before?.();
  await submit(button(t.book.reserve), 'confirm');
  await expect(
    page.getByRole('heading', {
      name: options.awaitingApproval ? t.book.doneTitleWaiting : t.book.doneTitle,
    }),
  ).toBeVisible();
  return {
    t,
    button,
    server,
    taken,
    free,
    opened: () => page.evaluate(() => (window as unknown as { opened: string[] }).opened),
    shared: () => page.evaluate(() => (window as unknown as { shared: string[] }).shared),
    /** Only the changes of the visit itself. */
    changes: () => server.writes.filter(({ path }) => /\/(cancel|reschedule)$/.test(path)),
  };
}
