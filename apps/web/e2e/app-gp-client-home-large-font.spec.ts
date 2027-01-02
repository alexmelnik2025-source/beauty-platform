import { expect, test, type Page, type Locator } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { placeWords } from '../../mobile-client/src/screens/home/placeWords';
import { recentMarketSalons, mockMarketSalon } from './market-fixture';
import { serveApp } from './mobile-app';
import { mockSalonNames, searchFor } from './salon-search';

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
  slug: 'studio-gp',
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
  slug: 'neighbor-gp',
  name: 'Pracownia Fryzjerska Wola',
  distanceKm: 1.2,
  priceFromGrosze: 12500,
};
test.beforeEach(async ({ page }) => {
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
  await mockSalonNames(page);
  await page.goto(app.url);
  await doubleText(page.getByText(homeWords('pl').search, { exact: true }));
});

test('home categories, location and salon search fit at 200%', async ({ page }) => {
  const words = placeWords('pl');
  await tap(page.getByRole('group', { name: homeWords('pl').location }).getByRole('button'));
  await fits(page.getByText(words.search, { exact: true }));
  const city = page.getByRole('textbox', { name: words.search });
  await city.fill('Warsz');
  await tap(button(page, salon.city));
  await expect(city).toHaveCount(0);
  for (const label of [t.catalog.allKinds, ...Object.values(t.specialty)])
    await fits(button(page, label));
  await tap(button(page, homeWords('pl').search));
  const search = page.getByRole('searchbox', { name: t.catalog.search });
  await fits(search);
  // The city chosen on the start screen is where the search begins.
  await expect(search).toHaveValue(salon.city);
  const results = page.waitForResponse(
    (response) => new URL(response.url()).searchParams.get('q') === 'Studio',
  );
  await searchFor(search, 'Studio');
  await expect(search).toHaveValue('Studio');
  await results;
  const card = page.getByRole('article', { name: salon.name });
  await tap(card.getByRole('button', { name: t.catalog.open }));
  await tap(page.getByRole('link', { name: neighbor.name, exact: true }));
  await expect(page.getByRole('heading', { name: neighbor.name, exact: true })).toBeVisible();
});
test('recent, ranked and recommended cards fit without photos at 200%', async ({ page }) => {
  const recent = page.getByRole('group', { name: t.catalog.recent });
  await fits(recent.getByRole('button', { name: salon.name }));
  await tap(button(page, t.catalog.clearLanguages));
  await expect(recent).toHaveCount(0);
  await expect(button(page, salon.name)).toHaveCount(2);
  await fits(button(page, salon.name).last());
  await tap(
    page
      .getByRole('group', { name: t.discovery.recommended })
      .getByRole('button', { name: salon.name }),
  );
  await expect(page.getByRole('heading', { name: salon.name, exact: true })).toBeVisible();
});
