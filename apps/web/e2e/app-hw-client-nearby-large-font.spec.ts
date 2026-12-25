import { expect, test, type Page, type Locator } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { recentMarketSalons, mockMarketSalon } from './market-fixture';
import { serveApp } from './mobile-app';
import { mockBookingSteps } from './booking-steps-fixture';
import { mockBookingAccount } from './booking-account';
import { formatPrice } from '../../mobile-client/src/format';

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
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await sample.page().addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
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

const salon = {
  slug: 'studio-hw',
  name: 'Studio Piękna i Pielęgnacji',
  city: 'Warszawa',
  addressLine: 'Aleje Jerozolimskie 120',
  specialties: ['hairdresser'],
  languages: ['pl'],
  rating: 4.9,
  reviewCount: 12345,
  currency: 'PLN',
  bookable: true,
  todayHours: [],
};
const neighbor = {
  ...salon,
  slug: 'neighbor-hw',
  name: 'PracowniaFryzjerskaWarszawaWola',
  distanceKm: 1.2,
  priceFromGrosze: 12500,
};

test('recent salon opens nearby details at 200%', async ({ page }) => {
  await mockMarketSalon(page, neighbor);
  await mockMarketSalon(page, salon);
  await recentMarketSalons(page, salon);
  await page.route('**/v1/public/locations?*', (r) =>
    r.fulfill({
      json: {
        items: new URL(r.request().url()).searchParams.has('nearSalon') ? [neighbor] : [salon],
        total: 1,
        page: 1,
        pageCount: 1,
        openNowCount: 0,
        languageCounts: { pl: 1 },
        specialtyCounts: { hairdresser: 1 },
      },
    }),
  );
  await page.goto(app.url);
  await doubleText(page.getByText(homeWords('pl').search, { exact: true }));
  await fits(button(page, homeWords('pl').search));
  await fits(button(page, t.catalog.allKinds));
  const recent = page.getByRole('group', { name: t.catalog.recent, exact: true });
  await fits(recent.getByRole('button', { name: t.catalog.clearLanguages }));
  await tap(recent.getByRole('button', { name: salon.name }));
  await fits(page.getByRole('heading', { name: t.salon.nearbyTitle }));
  const link = page.getByRole('link', { name: neighbor.name, exact: true });
  await expect(link).toContainText(neighbor.addressLine);
  await tap(link);
  await expect(page.getByRole('heading', { name: neighbor.name, exact: true })).toBeVisible();
});
test('regular and discounted times', async ({ page }) => {
  const { path, slot } = await mockBookingSteps(page);
  await mockBookingAccount(page, 'pl');
  await page.route('**/v1/public/locations/studio-nz/availability?*', (r) =>
    r.fulfill({
      json: {
        slots: [
          slot,
          {
            ...slot,
            start: slot.start.replace('11:00', '12:00'),
            time: '12:00',
            discountPercent: 20,
          },
        ],
      },
    }),
  );
  await page.goto(app.url + path);
  await doubleText(page.getByRole('heading', { name: t.book.chooseMaster }));
  await page.getByRole('button', { name: /^Ola,/ }).click();
  const regular = page.getByRole('button', { name: slot.time, exact: true });
  await fits(regular);
  await expect(regular).not.toContainText('%');
  const price = formatPrice(8000, 'PLN', 'pl');
  const discounted = page.getByRole('button', {
    name: `12:00 · ${t.visit.price} ${price} · ${t.visit.discount} −20%`,
    exact: true,
  });
  await expect(discounted.getByText(price)).toHaveCSS('text-decoration-line', 'line-through');
  const hold = page.waitForRequest('**/holds');
  await tap(discounted);
  expect((await hold).postDataJSON().start).toContain('12:00');
});
