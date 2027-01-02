import { expect, test, type Route } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { serveApp } from './mobile-app';
import { mockSalonNames, searchFor } from './salon-search';

const empty = {
  items: [],
  page: 1,
  total: 0,
  pageCount: 0,
  specialtyCounts: {},
  languageCounts: {},
  openNowCount: 0,
};
const salon = {
  slug: 'iris',
  name: 'Studio Iris',
  addressLine: 'Jasna 12',
  postalCode: '00-001',
  city: 'Warszawa',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  languages: [],
  todayHours: [],
  rating: null,
  distanceKm: null,
  priceFromGrosze: null,
};
const first = { ...empty, items: [salon], total: 2, pageCount: 2 };
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ locale: 'pl', isMobile: true });

for (const width of [320, 390]) {
  test(`catalogue retries the same search and overlapping page at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    const t = DICTIONARIES.pl;
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const reads: string[] = [];
    let late: Route | undefined;
    await page.route('**/v1/public/locations?*', (route) => {
      const params = new URL(route.request().url()).searchParams;
      const query = params.get('q');
      if (query === 'old') {
        late = route;
        return;
      }
      if (query !== 'Studio') return route.fulfill({ json: empty });
      const number = params.get('page')!;
      const retry = reads.includes(number);
      reads.push(number);
      if (!retry) return route.abort('internetdisconnected');
      return route.fulfill({
        json:
          number === '1'
            ? first
            : {
                ...first,
                page: 2,
                items: [salon, { ...salon, slug: 'rose', name: 'Studio Rose' }],
              },
      });
    });
    await mockSalonNames(page);
    await page.goto(app.url);
    await button(homeWords('pl').search).click();
    const search = page.getByRole('searchbox', { name: t.catalog.search });
    const noMatch = page.getByText(t.catalog.noMatch, { exact: true });
    const alert = page.getByRole('alert');
    const cards = page.getByRole('article');
    await expect(noMatch).toBeVisible();
    await searchFor(search, 'old');
    await expect.poll(() => !!late).toBe(true);
    await searchFor(search, 'Studio');
    await expect(alert).toHaveText(t.error.network);
    await expect(noMatch).toHaveCount(0);
    await button(t.retry).click();
    await expect(cards).toHaveAccessibleName(salon.name);
    await late!.fulfill({ json: empty });
    await button(t.catalog.more).click();
    await expect(alert).toHaveText(t.error.network);
    await expect(cards).toHaveAccessibleName(salon.name);
    await expect(noMatch).toHaveCount(0);
    await expect(button(t.retry)).toBeInViewport();
    await button(t.retry).click();
    await expect(cards).toHaveCount(2);
    await expect(cards.first()).toHaveAccessibleName(salon.name);
    await expect(cards.last()).toHaveAccessibleName('Studio Rose');
    await expect(alert).toHaveCount(0);
    await expect(button(t.catalog.more)).toHaveCount(0);
    await expect(search).toHaveValue('Studio');
    expect(reads).toEqual(['1', '1', '2', '2']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}
