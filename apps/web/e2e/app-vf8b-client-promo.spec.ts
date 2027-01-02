import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import type { BookedVisit, Hold, Locale } from '../../mobile-client/src/api';
import { DICTIONARIES, fill, LOCALES } from '../../mobile-client/src/i18n';
import { promoDiscount, promoWords } from '../../mobile-client/src/screens/booking/promoWords';
import { expectAuditTextFits } from './audit-business';
import { bookVisit, product, TOKEN } from './booking-done-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({
  viewport: { width: 320, height: 844 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
});

type Code = { percent?: number; amount?: number; error?: string };
const BOOK = '**/v1/client/holds/nz/confirm';
const CHECK = '**/v1/client/holds/*/promo-code';
const APPLY = '**/v1/client/appointments/visit/promo-code';
const refuse = (route: Route, code: string, status = 409) =>
  route.fulfill({ status, json: { error: { code } } });

/** The server's rules in short: the code counts from the full price and the bigger discount wins. */
async function promoServer(page: Page, codes: Record<string, Code>, hold: Partial<Hold> = {}) {
  const held = { priceGrosze: 8000, listPriceGrosze: null as number | null, ...hold };
  const server = {
    codes,
    held,
    checks: [] as unknown[],
    bookings: [] as { key?: string; body: Record<string, unknown> }[],
    applied: [] as unknown[],
    /** The next answers, before the server's own. */
    checkAnswers: [] as ((route: Route) => Promise<void>)[],
    bookAnswers: [] as ((route: Route) => Promise<void>)[],
    applyAnswers: [] as ((route: Route, apply: () => unknown) => Promise<void>)[],
    visit: {} as BookedVisit,
  };
  function quote(input: string, price: number, current: number) {
    const code = input.replace(/\s/g, '').toUpperCase();
    const found = server.codes[code];
    if (!found) return { error: 'PROMO_NOT_FOUND' };
    if (found.error) return { error: found.error };
    const discountGrosze = Math.min(
      price,
      found.amount ?? Math.floor((price * found.percent!) / 100),
    );
    const totalGrosze = price - discountGrosze;
    if (totalGrosze >= current) return { error: 'PROMO_BETTER_DISCOUNT' };
    const percent = found.percent ?? null;
    return {
      quote: { code, currency: 'PLN', percent, priceGrosze: price, discountGrosze, totalGrosze },
    };
  }
  await page.route('**/v1/public/locations/studio-nz/holds', async (route) => {
    const { start } = route.request().postDataJSON() as { start: string };
    const time = start.slice(11, 16);
    await route.fulfill({
      json: {
        date: start.slice(0, 10),
        time,
        start,
        holdId: time === '10:35' ? 'nz' : 'nz2',
        holdToken: 'hold-secret',
        expiresAt: start.slice(0, 10) + 'T07:10:00.000Z',
        staffName: 'Alexandr',
        serviceName: 'Włosy i broda',
        currency: 'PLN',
        happyHourPercent: null,
        ...held,
      },
    });
  });
  await page.route(CHECK, async (route) => {
    const body = route.request().postDataJSON() as { code: string };
    server.checks.push(body);
    const answer = server.checkAnswers.shift();
    if (answer) return answer(route);
    const result = quote(body.code, held.listPriceGrosze ?? held.priceGrosze, held.priceGrosze);
    return result.quote ? route.fulfill({ json: result.quote }) : refuse(route, result.error!);
  });
  await page.route(BOOK, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    server.bookings.push({ key: route.request().headers()['idempotency-key'], body });
    const answer = server.bookAnswers.shift();
    if (answer) return answer(route);
    const promo = body.promoCode as { code: string; expectedTotalGrosze: number } | undefined;
    if (!promo) return route.fallback();
    const result = quote(promo.code, held.listPriceGrosze ?? held.priceGrosze, held.priceGrosze);
    if (!result.quote) return refuse(route, result.error!);
    if (result.quote.totalGrosze !== promo.expectedTotalGrosze)
      return refuse(route, 'PROMO_PRICE_CHANGED');
    const { code, currency, percent, discountGrosze } = result.quote;
    // The fixture's own visit, with the discount saved in the same step.
    const response = await page.evaluate(async () => {
      const r = await fetch('/v1/client/appointments/visit');
      return r.json();
    });
    server.visit = {
      ...response,
      promoCode: { code, currency, percent, discountGrosze },
      discountGrosze,
    };
    await page.route(/\/v1\/client\/appointments\/visit$/, (r) =>
      r.fulfill({ json: server.visit }),
    );
    return route.fulfill({ json: { manageToken: TOKEN, appointment: server.visit } });
  });
  /** A code on the booked visit: applying the same one again changes nothing. */
  async function afterBooking(visit: unknown) {
    server.visit = visit as BookedVisit;
    await page.route(/\/v1\/client\/appointments\/visit$/, (r) =>
      r.fulfill({ json: server.visit }),
    );
    await page.route(APPLY, async (route) => {
      const { code: input } = route.request().postDataJSON() as { code: string };
      server.applied.push(input);
      const price = server.visit.service.priceGrosze;
      const result = quote(input, price, price - server.visit.discountGrosze);
      const apply = () => {
        if (result.quote && !server.visit.promoCode) {
          const { code, currency, percent, discountGrosze } = result.quote;
          server.visit = {
            ...server.visit,
            promoCode: { code, currency, percent, discountGrosze },
            discountGrosze,
          };
        }
        return server.visit;
      };
      const answer = server.applyAnswers.shift();
      if (answer) return answer(route, apply);
      return result.quote ? route.fulfill({ json: apply() }) : refuse(route, result.error!);
    });
  }
  return { server, afterBooking };
}

const words = promoWords.pl;
const field = (page: Page, locale: Locale = 'pl') =>
  page.getByRole('textbox', { name: promoWords[locale].title, exact: true });
const footer = (page: Page) => page.getByTestId('booking-step-footer');
const applied = (page: Page) => page.getByTestId('applied-promo');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const money = (zl: string) => new RegExp('(^|[^0-9])' + zl + '\\s*zł');
const visitLine = (page: Page) => page.getByText(/^Włosy i broda · Alexandr ·/);
const taken = (page: Page, text: string) =>
  applied(page).getByText(text.replace(/(\d) zł/, '$1\u00a0zł'), { exact: true });
const reserve = DICTIONARIES.pl.book.reserve;

/** The code and the bonuses are one row of the summary: what it holds opens with a tap. */
async function openCode(page: Page) {
  // The products come a moment later and push this row down.
  await expect(page.getByTestId('summary-products')).toBeVisible();
  await expect(page.getByTestId('summary-code')).toHaveAttribute('aria-expanded', 'false');
  await page.getByTestId('summary-code').click();
}
async function applyCode(page: Page, code: string, locale: Locale = 'pl') {
  await field(page, locale).fill(code);
  await button(page, promoWords[locale].apply).click();
}
const doubleTap = (target: Locator) =>
  target.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
}

test('Reserve checks a typed code before booking, including after an edit', async ({ page }) => {
  const promo = promoServerFor(page, { ZIMA20: { percent: 20 } });
  await bookVisit(page, app.url, {
    setup: promo.setup,
    before: async () => {
      await openCode(page);
      await field(page).fill('NIEMA');
      await button(page, reserve).click();
      await expect(field(page)).toHaveAccessibleDescription('! ' + words.notFound);
      expect(promo.server.bookings).toHaveLength(0);

      await field(page).fill(' zima20 ');
      await doubleTap(button(page, reserve));
      await expect(footer(page)).toContainText(money('64'));
      expect(promo.server.checks).toHaveLength(2);
      expect(promo.server.bookings).toHaveLength(0);
    },
  });
  expect(promo.server.bookings).toHaveLength(1);
  expect(promo.server.bookings[0]!.body.promoCode).toEqual({
    code: 'ZIMA20',
    expectedTotalGrosze: 6400,
  });
});

test('a percent code: the server price before booking, in the booking and after it', async ({
  page,
}) => {
  const logs: string[] = [];
  page.on('console', (message) => logs.push(message.text()));
  const promo = promoServerFor(page, { ZIMA20: { percent: 20 } });
  await bookVisit(page, app.url, {
    choose: 1,
    setup: promo.setup,
    before: async () => {
      await openCode(page);
      await expect(footer(page)).toContainText(money('80'));
      await field(page).fill(' zima 20 ');
      await doubleTap(button(page, words.apply));
      await expect(applied(page)).toContainText('Kod promocyjny ZIMA20');
      await expect(taken(page, '−20% na usługę: −16 zł')).toBeVisible();
      await expect(field(page)).toHaveCount(0);
      const old = footer(page).getByText('80', { exact: true });
      await expect(old).toHaveCSS('text-decoration-line', 'line-through');
      await expect(footer(page)).toContainText(money('64'));
      // Products keep their price.
      await page.getByTestId('summary-products').click();
      await expect(page.getByText(/^120\s*zł po usłudze$/)).toBeVisible();
      expect(promo.server.checks).toEqual([{ holdToken: 'hold-secret', code: 'zima 20' }]);
    },
  });
  expect(promo.server.bookings).toHaveLength(1);
  expect(promo.server.bookings[0]!.body.promoCode).toEqual({
    code: 'ZIMA20',
    expectedTotalGrosze: 6400,
  });
  await expect(visitLine(page)).toContainText(money('64'));
  await expect(applied(page)).toContainText('Kod promocyjny ZIMA20');
  await expect(taken(page, '−20% na usługę: −16 zł')).toBeVisible();
  await expect(button(page, words.have)).toHaveCount(0);
  await expect(button(page, words.remove)).toHaveCount(0);
  await expect(page.getByText(/^120\s*zł, płatność w salonie$/)).toBeVisible();
  for (const secret of ['ZIMA20', 'zima 20', 'hold-secret', TOKEN])
    expect(logs.filter((line) => line.includes(secret))).toEqual([]);
});

test('an amount code can be taken off, and the booking is made without it', async ({ page }) => {
  const promo = promoServerFor(page, { MINUS30: { amount: 3000 } });
  await bookVisit(page, app.url, {
    setup: promo.setup,
    before: async () => {
      await openCode(page);
      await applyCode(page, 'MINUS30');
      await expect(taken(page, 'Rabat na usługę: −30 zł')).toBeVisible();
      await expect(footer(page)).toContainText(money('50'));
      await button(page, words.remove).click();
      await expect(field(page)).toHaveValue('');
      await expect(footer(page)).toContainText(money('80'));
      await expect(footer(page)).not.toContainText(money('50'));
    },
  });
  expect(promo.server.bookings[0]!.body).not.toHaveProperty('promoCode');
  await expect(visitLine(page)).toContainText(money('80'));
});

test('a refused code says why at the field and never stops the booking', async ({ page }) => {
  const promo = promoServerFor(page, {
    STARY: { error: 'PROMO_EXPIRED' },
    UZYTY: { error: 'PROMO_USED' },
    LIMIT: { error: 'PROMO_USED_UP' },
    NOWY: { error: 'PROMO_FIRST_VISIT_ONLY' },
    BRODA: { error: 'PROMO_NOT_FOR_SERVICE' },
  });
  await bookVisit(page, app.url, {
    setup: promo.setup,
    before: async () => {
      await openCode(page);
      for (const [code, reason] of [
        ['NIEMA', words.notFound],
        ['STARY', words.expired],
        ['UZYTY', words.used],
        ['LIMIT', words.usedUp],
        ['NOWY', words.firstVisitOnly],
        ['BRODA', words.notForService],
      ] as const) {
        await applyCode(page, code);
        await expect(page.getByRole('alert')).toHaveText('! ' + reason);
        await expect(field(page)).toHaveAttribute('aria-invalid', 'true');
        await expect(field(page)).toHaveAccessibleDescription('! ' + reason);
        await expect(field(page)).toHaveValue(code);
        await expect(footer(page)).toContainText(money('80'));
        await expect(button(page, reserve)).toBeEnabled();
      }
      promo.server.checkAnswers.push((route) => refuse(route, 'RATE_LIMITED', 429));
      await applyCode(page, 'KOLEJNY');
      await expect(page.getByRole('alert')).toHaveText('! ' + DICTIONARIES.pl.error.tooMany);
    },
  });
  expect(promo.server.bookings).toHaveLength(1);
  expect(promo.server.bookings[0]!.body).not.toHaveProperty('promoCode');
});

test('a promotion: a smaller code leaves it, a bigger one takes its place', async ({ page }) => {
  const promo = promoServerFor(
    page,
    { MALY: { percent: 10 }, ROWNY: { percent: 20 }, DUZY: { percent: 30 } },
    { priceGrosze: 6400, listPriceGrosze: 8000, happyHourPercent: 20 },
  );
  await bookVisit(page, app.url, {
    setup: promo.setup,
    before: async () => {
      await openCode(page);
      for (const code of ['MALY', 'ROWNY']) {
        await applyCode(page, code);
        await expect(page.getByRole('alert')).toHaveText('! ' + words.betterDiscount);
        await expect(footer(page)).toContainText(money('64'));
        await expect(visitLine(page)).toContainText('−20%');
      }
      await applyCode(page, 'DUZY');
      await expect(footer(page)).toContainText(money('56'));
      await expect(footer(page).getByText('80', { exact: true })).toBeVisible();
      await expect(taken(page, '−30% na usługę: −24 zł')).toBeVisible();
      await expect(visitLine(page)).not.toContainText('−20%');
    },
  });
  expect(promo.server.bookings[0]!.body.promoCode).toEqual({
    code: 'DUZY',
    expectedTotalGrosze: 5600,
  });
});

for (const change of ['ends', 'changes'] as const) {
  test(`a code that ${change} before the booking: the new price first, then the booking`, async ({
    page,
  }) => {
    const promo = promoServerFor(page, { ZIMA20: { percent: 20 } });
    const next = change === 'ends' ? '80' : '72';
    await bookVisit(page, app.url, {
      setup: promo.setup,
      before: async () => {
        await openCode(page);
        await applyCode(page, 'ZIMA20');
        await expect(footer(page)).toContainText(money('64'));
        promo.server.codes.ZIMA20 =
          change === 'ends' ? { error: 'PROMO_EXPIRED' } : { percent: 10 };
        await doubleTap(button(page, reserve));
        const alert = page.getByRole('alert');
        await expect(alert).toBeInViewport();
        await expect(alert).toContainText(
          fill(words.newPrice, { price: `${next}\u00a0zł`, button: reserve }),
        );
        if (change === 'ends') {
          await expect(alert).toContainText(words.expired);
          await expect(field(page)).toHaveValue('ZIMA20');
        } else
          await expect(applied(page)).toContainText(
            /^Kod promocyjny ZIMA20−10% na usługę: −8\s*zł/,
          );
        await expect(footer(page)).toContainText(money(next));
        await expect(footer(page)).not.toContainText(money('64'));
        await expect(button(page, reserve)).toBeEnabled();
        expect(promo.server.bookings).toHaveLength(1);
      },
    });
    expect(promo.server.bookings).toHaveLength(2);
    if (change === 'ends') expect(promo.server.bookings[1]!.body).not.toHaveProperty('promoCode');
    else
      expect(promo.server.bookings[1]!.body.promoCode).toEqual({
        code: 'ZIMA20',
        expectedTotalGrosze: 7200,
      });
    await expect(visitLine(page)).toContainText(money(next));
  });
}

test('a lost booking answer is repeated with the same code and key', async ({ page }) => {
  const promo = promoServerFor(page, { ZIMA20: { percent: 20 } });
  await bookVisit(page, app.url, {
    setup: promo.setup,
    before: async () => {
      await openCode(page);
      // A lost check is simply asked again.
      promo.server.checkAnswers.push((route) => route.abort('connectionreset'));
      await applyCode(page, 'ZIMA20');
      await expect(page.getByRole('alert')).toHaveText('! ' + DICTIONARIES.pl.error.network);
      await button(page, words.apply).click();
      await expect(footer(page)).toContainText(money('64'));
      promo.server.bookAnswers.push((route) => route.abort('connectionreset'));
      await button(page, reserve).click();
      await expect(page.getByRole('alert')).toHaveText(DICTIONARIES.pl.error.network);
      await expect(button(page, words.remove)).toBeDisabled();
    },
  });
  const [first, second] = promo.server.bookings;
  expect(promo.server.bookings).toHaveLength(2);
  expect(second).toEqual(first);
  await expect(visitLine(page)).toContainText(money('64'));
});

test('another time: the code is checked again before anything can be booked', async ({ page }) => {
  const promo = promoServerFor(page, { ZIMA20: { percent: 20 } });
  await page.route('**/v1/client/holds/nz2/confirm', (route) => route.abort());
  await bookVisit(page, app.url, {
    setup: promo.setup,
    before: async () => {
      await openCode(page);
      const { move } = DICTIONARIES.pl.visit;
      await applyCode(page, 'ZIMA20');
      await expect(footer(page)).toContainText(money('64'));
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      promo.server.checkAnswers.push(async (route) => {
        await gate;
        await refuse(route, 'PROMO_EXPIRED');
      });
      await button(page, move).click();
      await button(page, '13:15').click();
      await expect(applied(page)).toContainText(DICTIONARIES.pl.loading);
      await expect(button(page, reserve)).toBeDisabled();
      release();
      await expect(page.getByRole('alert')).toContainText(words.expired);
      await expect(page.getByRole('alert')).toContainText(money('80'));
      await expect(button(page, reserve)).toBeEnabled();

      // Back at the first time the code works again and is kept through the next change.
      await applyCode(page, 'ZIMA20');
      await expect(footer(page)).toContainText(money('64'));
      await button(page, move).click();
      await button(page, '10:35').click();
      await expect(applied(page)).toContainText(money('16'));
      await expect(footer(page)).toContainText(money('64'));
      expect(promo.server.bookings).toEqual([]);
    },
  });
  expect(promo.server.bookings).toHaveLength(1);
});

test('bonuses pay only their share of the price with the code', async ({ page }) => {
  const promo = promoServerFor(page, { POLOWA: { percent: 50 } });
  await bookVisit(page, app.url, {
    setup: async () => {
      await promo.setup();
      await page.route('**/v1/client/holds/nz/bonus', (r) =>
        r.fulfill({ json: { availableGrosze: 2400 } }),
      );
      await page.addInitScript(() => {
        const original = window.fetch;
        window.fetch = async (...args) => {
          const response = await original(...args);
          if (!String(args[0]).endsWith('/v1/public/locations/studio-nz')) return response;
          return Response.json({ ...(await response.json()), loyaltyEnabled: true });
        };
      });
    },
    before: async () => {
      await openCode(page);
      await page.getByRole('button', { name: /Zapłać bonusami 24\s*zł/ }).click();
      await applyCode(page, 'POLOWA');
      await expect(page.getByText(/Cofnij wybór bonusów · 12\s*zł/)).toBeVisible();
    },
  });
  expect(promo.server.bookings[0]!.body).toMatchObject({
    bonusGrosze: 1200,
    promoCode: { code: 'POLOWA', expectedTotalGrosze: 4000 },
  });
});

/** The booked visit on the last screen, with the server ready to take a code. */
async function booked(
  page: Page,
  codes: Record<string, Code>,
  options: Parameters<typeof bookVisit>[2] = {},
) {
  const promo = promoServerFor(page, codes);
  const visit = await bookVisit(page, app.url, { ...options, setup: promo.setup });
  await promo.afterBooking(visit.server.visit);
  return { ...visit, promo: promo.server };
}
const sheet = (page: Page) => page.getByTestId('promo-sheet');

test('a forgotten code after booking: one change, the new price and the code', async ({ page }) => {
  const { promo } = await booked(page, { ZIMA20: { percent: 20 } }, { choose: 1 });
  await expect(visitLine(page)).toContainText(money('80'));
  await button(page, words.have).click();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(field(page)).toBeFocused();
  await applyCode(page, 'NIEMA');
  await expect(sheet(page).getByRole('alert')).toHaveText('! ' + words.notFound);
  await expect(visitLine(page)).toContainText(money('80'));
  await field(page).fill('zima20');
  await expect(sheet(page).getByRole('alert')).toHaveCount(0);
  await doubleTap(button(page, words.apply));
  await expect(sheet(page)).toHaveCount(0);
  await expect(visitLine(page)).toContainText(money('64'));
  await expect(applied(page)).toContainText('Kod promocyjny ZIMA20');
  await expect(taken(page, '−20% na usługę: −16 zł')).toBeVisible();
  await expect(button(page, words.have)).toHaveCount(0);
  await expect(page.getByText(/^120\s*zł, płatność w salonie$/)).toBeVisible();
  expect(promo.applied).toEqual(['NIEMA', 'zima20']);
});

for (const landed of [true, false]) {
  test(`a lost answer after booking, the code ${landed ? 'was' : 'was not'} saved`, async ({
    page,
  }) => {
    const { promo } = await booked(page, { ZIMA20: { percent: 20 } });
    promo.applyAnswers.push((route, apply) => {
      if (landed) apply();
      return route.abort('connectionreset');
    });
    await button(page, words.have).click();
    await applyCode(page, 'ZIMA20');
    if (!landed) {
      await expect(sheet(page).getByRole('alert')).toHaveText('! ' + DICTIONARIES.pl.error.network);
      await expect(visitLine(page)).toContainText(money('80'));
      await button(page, words.apply).click();
    }
    await expect(sheet(page)).toHaveCount(0);
    await expect(visitLine(page)).toContainText(money('64'));
    expect(promo.applied).toHaveLength(landed ? 1 : 2);
  });
}

test('after a move the price is the one the server returned', async ({ page }) => {
  const { t, free, server, promo } = await booked(page, { ZIMA20: { percent: 20 } });
  await button(page, words.have).click();
  await applyCode(page, 'ZIMA20');
  await expect(visitLine(page)).toContainText(money('64'));
  const { promoCode: _promo, ...visit } = promo.visit;
  // Happy hours at the new time are better than the code: the server keeps only them.
  server.answers.push((route) =>
    route.fulfill({
      json: {
        ...visit,
        time: free.time,
        start: new Date(free.start).toISOString(),
        service: { ...visit.service, priceGrosze: 4800 },
        discountGrosze: 0,
      },
    }),
  );
  await button(page, t.visit.move).click();
  await expect(applied(page)).toBeVisible();
  await button(page, free.time).click();
  await button(page, t.visit.moveYes).click();
  await expect(page.getByText(new RegExp('^' + free.time + ' · '))).toBeVisible();
  await expect(visitLine(page)).toContainText(money('48'));
  await expect(page.getByText(words.replaced)).toBeVisible();
  await expect(applied(page)).toHaveCount(0);
  await expect(button(page, words.have)).toBeVisible();
});

test('a visit whose percentage is not known, or is not what was taken, shows the amount only', async ({
  page,
}) => {
  const { promo } = await booked(page, { ZIMA20: { percent: 20 } });
  const code = { code: 'ZIMA20', currency: 'PLN', discountGrosze: 1000 };
  promo.applyAnswers.push((route) =>
    route.fulfill({
      json: { ...promo.visit, discountGrosze: 1000, promoCode: { ...code, percent: 20 } },
    }),
  );
  await button(page, words.have).click();
  await applyCode(page, 'ZIMA20');
  await expect(taken(page, 'Rabat na usługę: −10 zł')).toBeVisible();
  await expect(applied(page)).not.toContainText('%');
  await expect(visitLine(page)).toContainText(money('70'));
});

test('the deadline that passed meanwhile closes the window and explains', async ({ page }) => {
  const { t, promo } = await booked(page, { ZIMA20: { percent: 20 } });
  promo.applyAnswers.push((route) => refuse(route, 'TOO_LATE_TO_CHANGE'));
  await button(page, words.have).click();
  await applyCode(page, 'ZIMA20');
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveText(t.visit.tooLate);
  await expect(button(page, words.have)).toHaveCount(0);
});

test('a session that ends in the window closes it with a reason', async ({ page }) => {
  const { t, promo } = await booked(page, { ZIMA20: { percent: 20 } });
  promo.applyAnswers.push((route) => refuse(route, 'UNAUTHORIZED', 401));
  await button(page, words.have).click();
  await applyCode(page, 'ZIMA20');
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveText(t.book.signInLead);
  await expect(button(page, words.have)).toHaveCount(0);
  await expect(visitLine(page)).toContainText(money('80'));
});

test('no row without a session or past the deadline', async ({ page }) => {
  await booked(page, {}, { guest: true, choose: 1 });
  // The products are read after the session has ended.
  await expect(page.getByText(product.name + ' × 1', { exact: true })).toBeVisible();
  await expect(button(page, words.have)).toHaveCount(0);
  await expect(visitLine(page)).toContainText(money('80'));
});
test('no row past the deadline', async ({ page }) => {
  const { t } = await booked(page, {}, { canChange: false });
  await expect(page.getByText(t.visit.tooLateHint)).toBeVisible();
  await expect(button(page, words.have)).toHaveCount(0);
});

async function doubleText(page: Page, sample: Locator) {
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
}
async function tappable(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  await expect(target).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(target);
  const box = (await target.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
}
async function aboveKeyboard(page: Page, locale: Locale, height: number) {
  await field(page, locale).click();
  await page.setViewportSize({ width: 320, height });
  await expect(field(page, locale)).toBeInViewport({ ratio: 1 });
  await expect(button(page, promoWords[locale].apply)).toBeInViewport({ ratio: 1 });
}

for (const locale of LOCALES) {
  test(`both screens at 320 px and 200% in ${locale}`, async ({ page }) => {
    const w = promoWords[locale];
    const t = DICTIONARIES[locale];
    const discount = promoDiscount(
      { percent: 20, discountGrosze: 1600, currency: 'PLN' },
      8000,
      locale,
    );
    const promo = promoServerFor(page, { ZIMA20: { percent: 20 } });
    const visit = await bookVisit(page, app.url, {
      locale,
      setup: promo.setup,
      before: async () => {
        await openCode(page);
        await doubleText(page, page.getByRole('heading', { name: w.title, exact: true }));
        await expectAuditTextFits(page.getByRole('heading', { name: w.title, exact: true }));
        await field(page, locale).fill('NIEMA');
        await aboveKeyboard(page, locale, 520);
        await button(page, w.apply).click();
        await expect(page.getByRole('alert')).toHaveText('! ' + w.notFound);
        await page.setViewportSize({ width: 320, height: 844 });
        await expectAuditTextFits(page.getByRole('alert'));
        await tappable(button(page, w.apply));
        await noSideScroll(page);
        await applyCode(page, 'ZIMA20', locale);
        await expect(applied(page).getByText(discount, { exact: true })).toBeVisible();
        await expectAuditTextFits(applied(page));
        await tappable(button(page, w.remove));
        await expectAuditTextFits(footer(page).getByText(/64\s*zł/));
        await noSideScroll(page);
        await button(page, w.remove).click();
      },
    });
    await promo.afterBooking(visit.server.visit);
    await tappable(button(page, w.have));
    await button(page, w.have).click();
    await field(page, locale).fill('NIEMA');
    await aboveKeyboard(page, locale, 420);
    await button(page, w.apply).click();
    await expectAuditTextFits(sheet(page).getByRole('alert'));
    await page.setViewportSize({ width: 320, height: 844 });
    await tappable(sheet(page).getByRole('button', { name: t.salon.closePhoto }));
    await noSideScroll(page);
    await applyCode(page, 'ZIMA20', locale);
    await expect(sheet(page)).toHaveCount(0);
    await expect(applied(page).getByText(discount, { exact: true })).toBeVisible();
    await expectAuditTextFits(applied(page));
    await expectAuditTextFits(visitLine(page));
    await noSideScroll(page);
  });
}

/** Routes registered last win, so the promo server joins once the fixture has its own. */
function promoServerFor(page: Page, codes: Record<string, Code>, hold: Partial<Hold> = {}) {
  let live: Awaited<ReturnType<typeof promoServer>> | undefined;
  return {
    setup: async () => {
      live = await promoServer(page, codes, hold);
    },
    get server() {
      return live!.server;
    },
    afterBooking: (visit: unknown) => live!.afterBooking(visit),
  };
}
