import { expect, test, type Page, type Locator } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { visitCardWords } from '../../mobile-client/src/screens/visitCardWords';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { marketSummary, marketWords } from '../../mobile-client/src/screens/marketWords';
import { recentMarketSalons, salonStock } from './market-fixture';
import { openClientTab, openVisitsSignIn } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/**', (r) =>
    r.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } }),
  );
});
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function doubleText(sample: Locator) {
  await expect(sample).toBeVisible();
  // Measure the same node before ResizeObserver can replace the grid with a list.
  const [normal, enlarged] = await sample.evaluate((el) => {
    const normal = parseFloat(getComputedStyle(el).fontSize);
    const style = document.createElement('style');
    style.textContent = '* { -webkit-text-size-adjust: 200% !important }';
    document.head.append(style);
    return [normal, parseFloat(getComputedStyle(el).fontSize)] as const;
  });
  expect(enlarged).toBeCloseTo(normal * 2, 1);
}

async function fits(item: Locator) {
  await item.scrollIntoViewIfNeeded();
  await expect(item).toBeInViewport({ ratio: 1 });
  const issue = await item.evaluate((el) => {
    const box = el.getBoundingClientRect();
    if (
      innerWidth !== 320 ||
      document.documentElement.scrollWidth !== 320 ||
      box.left < -1 ||
      box.right > 321
    )
      return 'page width';
    if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
      return 'clipped content';
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const lines: DOMRect[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim()) continue;
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        if (
          line.left < box.left - 1 ||
          line.right > box.right + 1 ||
          line.top < box.top - 1 ||
          line.bottom > box.bottom + 1 ||
          lines.some(
            (other) =>
              other.left < line.right - 1 &&
              other.right > line.left + 1 &&
              other.top < line.bottom - 1 &&
              other.bottom > line.top + 1,
          )
        )
          return node.textContent;
        lines.push(line);
      }
    }
    return null;
  });
  expect(issue, item.toString()).toBeNull();
}
async function tap(item: Locator) {
  await fits(item);
  const box = (await item.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await item.click();
}

test('sign-in code and resend actions fit at 200%', async ({ page }) => {
  await page.route('**/v1/client/auth/code', (r) =>
    r.fulfill({ json: { codeExpiresAt: new Date(Date.now() + 600000).toISOString() } }),
  );
  await page.goto(app.url);
  await openVisitsSignIn(page);
  const email = page.getByRole('textbox', { name: t.signIn.email });
  await doubleText(email);
  await email.fill('a@b.pl');
  await tap(button(page, t.signIn.sendCode));
  const code = page.getByRole('textbox', { name: t.signIn.code });
  await code.fill('123456');
  await fits(code);
  await fits(button(page, t.signIn.confirm));
  await fits(button(page, t.signIn.resend));
  await tap(button(page, t.signIn.otherEmail));
  await expect(email).toBeVisible();
});

test('visit card and details fit at 200%', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ai'));
  const date = '2099-12-10';
  const visit = {
    id: 'ai',
    date,
    time: '10:00',
    start: date + 'T09:00:00Z',
    end: date + 'T09:30:00Z',
    status: 'confirmed',
    canChange: false,
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    salon: { name: 'Salon AI', slug: 'ai', addressLine: 'Prosta 1', city: 'Warszawa' },
    staff: { id: 'ola', displayName: 'Aleksandra Kowalska' },
    service: { id: 'cut', name: 'Strzyżenie', priceGrosze: 6000, durationMinutes: 30 },
    bookAgain: { slug: 'ai', serviceId: 'cut', staffId: 'ola' },
    coupons: [],
    discountGrosze: 0,
  };
  const reply = (path: string, json: unknown) =>
    page.route('**/v1/client/' + path, (route) => route.fulfill({ json }));
  await reply('me', { email: 'ai@example.test', locale: 'pl' });
  await reply('me/summary', { completed: 0, salons: 0, firstVisitAt: null, spent: [] });
  await reply('me/contact', { name: null, phone: null });
  await reply('waitlist', { items: [] });
  await reply('appointments?scope=upcoming', { items: [visit] });
  await reply('appointments?scope=past', { items: [] });
  await reply('appointments/ai', visit);
  await reply('appointments/ai/photos', { items: [] });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await doubleText(page.getByRole('heading', { name: t.visits.title, exact: true }));
  await tap(button(page, '10:00 Strzyżenie, Salon AI'));
  await fits(page.getByText('Strzyżenie · Aleksandra Kowalska · 30 min', { exact: true }));
  await fits(page.getByText(visitCardWords.pl.toPay, { exact: true }));
  await tap(button(page, t.visit.back));
});

const salon = {
  slug: 'studio-bp',
  name: 'Studio Magnolia',
  addressLine: 'Jasna 12',
  postalCode: '00-001',
  city: 'Warszawa',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  languages: [],
};
const hours = [{ start: '00:00', end: '24:00' }];
const review = {
  id: 'review-four',
  rating: 4,
  text: 'Bardzo miła obsługa, chętnie wrócę na kolejne strzyżenie.',
  staffName: 'Aleksandra Nowak',
  serviceName: 'Strzyżenie',
  createdAt: '2026-11-23T12:00:00Z',
};

async function mockSalon(page: Page) {
  const base = '**/v1/public/locations';
  await page.route(base + '?*', (route) =>
    route.fulfill({
      json: {
        items: [
          { ...salon, todayHours: hours, rating: null, distanceKm: null, priceFromGrosze: null },
        ],
        page: 1,
        pageCount: 1,
        total: 1,
        openNowCount: 1,
        specialtyCounts: {},
        languageCounts: {},
      },
    }),
  );
  const detail = base + '/' + salon.slug;
  await page.route(detail, (route) =>
    route.fulfill({
      json: {
        ...salon,
        todayHours: { date: '2026-11-24', intervals: hours },
        openingHours: [],
        categories: [],
        services: [],
        staff: [],
        photos: [],
      },
    }),
  );
  await page.route(detail + '/free-today', (route) => route.fulfill({ json: { staffIds: [] } }));
  await page.route(detail + '/reviews*', (route) =>
    route.fulfill({
      json: {
        enabled: true,
        count: 2,
        average: 4.5,
        stars: [0, 0, 0, 1, 1],
        staff: [],
        items: [review],
        nextBefore: null,
      },
    }),
  );
  await page.route(detail + '/gift-vouchers/ZZZZ-ZZZZ', (route) =>
    route.fulfill({
      status: 404,
      json: { error: { code: 'NOT_FOUND' } },
    }),
  );
}

test('voucher code, error and review filters fit at 200%', async ({ page }) => {
  await mockSalon(page);
  await page.goto(app.url);
  await button(page, homeWords('pl').search).click();
  await page
    .getByRole('article', { name: salon.name })
    .getByRole('button', { name: t.catalog.open })
    .click();
  await button(page, t.salon.voucherTitle).click();
  const code = page.getByRole('textbox', { name: t.voucherCheck.code });
  await doubleText(code);
  await code.fill('ZZZZ-ZZZZ');
  await fits(code);
  await tap(button(page, t.voucherCheck.check));
  await fits(page.getByRole('alert').filter({ hasText: t.voucherCheck.notFound }));
  await tap(button(page, t.voucherCheck.close));
  const reviews = page.getByRole('region', { name: t.salonReviews.title });
  await fits(reviews.getByText(review.text));
  await fits(reviews.getByText(/Aleksandra Nowak/));
  const stars = reviews.getByRole('radio', { name: '★ 4 (1)' });
  await tap(stars);
  await expect(stars).toBeChecked();
});

test('catalog, filters, full product name and offers fit at 200%', async ({ page }) => {
  const w = marketWords.pl;
  const name = 'Olejek do pielęgnacji włosów i skóry głowy';
  const salons = [
    { slug: 'park', name: 'Salon Park' },
    { slug: 'luna', name: 'Studio Luna' },
  ];
  await recentMarketSalons(page, ...salons);
  for (const [i, salon] of salons.entries()) {
    const oil = {
      id: salon.slug,
      catalogProductId: 'oil',
      name,
      available: true,
      category: 'beard',
      priceGrosze: 12300 + i * 250,
    };
    await page.route('**/v1/public/locations/' + salon.slug + '/products', (r) =>
      r.fulfill({
        json: salonStock([
          oil,
          ...(i
            ? []
            : [{ ...oil, id: 'gel', catalogProductId: 'gel', name: 'Żel', priceGrosze: 2000 }]),
        ]),
      }),
    );
  }
  await page.goto(app.url);
  await openClientTab(page, 'market');
  await doubleText(page.getByRole('heading', { name: 'Market', exact: true }));
  await expect(page.getByText(marketSummary('pl', 2), { exact: true })).toBeVisible();
  // ResizeObserver switches the grid to a new list after the font size changes.
  await expect(page.getByText(name, { exact: true })).toHaveCSS('-webkit-line-clamp', 'none');
  await fits(page.getByRole('heading', { name: w.recommended, exact: true }));
  await tap(button(page, w.save + ': ' + name));
  await expect(button(page, w.unsave + ': ' + name)).toBeVisible();
  await fits(page.getByText(name, { exact: true }));
  await tap(button(page, t.shop.all));
  await tap(button(page, w.filters));
  await fits(page.getByText(w.available, { exact: true }));
  await tap(page.getByRole('switch', { name: w.available }));
  await tap(page.getByRole('button', { name: /^Pokaż 2/ }));
  await fits(page.getByText(name, { exact: true }));
  await page.getByRole('button', { name: /^Olejek do/ }).click();
  await fits(page.getByRole('heading', { name, exact: true }));
  const offer = page.getByRole('radio', { name: /Studio Luna/ });
  await tap(offer);
  await expect(offer).toBeChecked();
  await tap(page.getByRole('button', { name: /^Do koszyka ·/ }));
});
