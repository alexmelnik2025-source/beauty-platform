import { expect, test, type Page, type Route } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { serveApp } from './mobile-app';

const slug = 'studio-gf';
const base = '**/v1/public/locations/' + slug;
const name = 'Studio ' + 'Aleksandra'.repeat(8);
const review = {
  id: 'gf-1',
  rating: 5,
  text: 'Fantastycznie! '.repeat(15).trim(),
  staffName: name,
  createdAt: '2026-12-01T10:00:00Z',
};
const empty = {
  enabled: true,
  count: 0,
  average: null,
  stars: [0, 0, 0, 0, 0],
  staff: [],
  items: [],
  nextBefore: null,
};
let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 800 } });
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function mockSalon(page: Page) {
  await page.route(base, (route) =>
    route.fulfill({
      json: {
        slug,
        name,
        timezone: 'Europe/Warsaw',
        currency: 'PLN',
        addressLine: 'Jasna 1',
        city: 'Warszawa',
        description: '  ',
        languages: [],
        photos: [],
        categories: [],
        staff: [],
        services: [],
        openingHours: [],
        todayHours: { date: '2026-12-01', intervals: [] },
      },
    }),
  );
  await page.route(base + '/free-today', (route) => route.fulfill({ json: { staffIds: [] } }));
}

for (const locale of ['pl', 'uk'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    const t = DICTIONARIES[locale];
    test('salon details and actions are available in keyboard order', async ({ page }) => {
      await mockSalon(page);
      await page.route(base + '/reviews*', (route) => route.fulfill({ json: empty }));
      await page.goto(app.url + '/' + locale + '/b/' + slug);
      const about = page.getByRole('tab', { name: t.salon.about, exact: true });
      await expect(about).toHaveAttribute('aria-selected', 'false');
      const share = page.getByRole('button', { name: t.salon.share, exact: true });
      await expect(share).toBeVisible();
      await about.focus();
      await page.keyboard.press('Enter');
      await expect(about).toHaveAttribute('aria-selected', 'true');
      await page.getByRole('button', { name: t.shop.title, exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(page.getByRole('button', { name: t.salon.voucherTitle })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(share).toBeFocused();
      const reviews = page.getByRole('region', { name: t.salonReviews.title });
      await expect(reviews.getByRole('status')).toHaveText(t.salonReviews.empty);
      await expect(reviews.getByRole('button')).toHaveCount(0);
      await expect(page.getByRole('img')).toHaveCount(0);
    });

    test('overlapping review pages survive a network retry and repeated activation', async ({
      page,
    }) => {
      await mockSalon(page);
      let capture!: (route: Route) => void;
      const pending = new Promise<Route>((resolve) => {
        capture = resolve;
      });
      const cursors: (string | null)[] = [];
      await page.route(base + '/reviews*', (route) => {
        const cursor = new URL(route.request().url()).searchParams.get('before');
        cursors.push(cursor);
        if (cursor && cursors.length === 2) return capture(route);
        return route.fulfill({
          json: {
            ...empty,
            count: 2,
            average: 4.5,
            stars: [0, 0, 0, 1, 1],
            items: cursor
              ? [review, { ...review, id: 'gf-2', rating: 4, text: 'Druga opinia' }]
              : [review],
            nextBefore: 'page-two',
          },
        });
      });
      await page.goto(app.url + '/' + locale + '/b/' + slug);
      const reviews = page.getByRole('region', { name: t.salonReviews.title });
      const first = reviews.getByText(review.text, { exact: true });
      await expect(first).toBeVisible();
      await page.evaluate(() => {
        for (const sheet of document.styleSheets)
          for (const rule of sheet.cssRules) {
            if (!(rule instanceof CSSStyleRule)) continue;
            for (const key of ['fontSize', 'lineHeight'] as const) {
              const size = rule.style[key];
              if (size.endsWith('px')) rule.style[key] = parseFloat(size) * 1.5 + 'px';
            }
          }
      });
      for (const field of [
        page.getByRole('heading', { name, exact: true }),
        first,
        reviews.getByText(name, { exact: false }),
      ]) {
        expect(
          await field.evaluate(
            (el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= 321,
          ),
        ).toBe(true);
      }
      await expect(
        reviews.getByRole('img', { name: fill(t.review.outOf, { n: '5' }), exact: true }),
      ).toBeVisible();
      const more = reviews.getByRole('button', { name: t.salonReviews.more });
      await more.evaluate((el) => {
        (el as HTMLElement).click();
        (el as HTMLElement).click();
      });
      await (await pending).abort();
      await expect(reviews.getByRole('alert')).toBeVisible();
      await reviews.getByRole('radio', { name: t.salonReviews.allStars, exact: true }).click();
      await expect(first).toBeVisible();
      await reviews.getByRole('button', { name: t.retry }).click();
      await expect(reviews.getByText('Druga opinia')).toBeVisible();
      await expect(first).toHaveCount(1);
      await expect(more).toHaveCount(0);
      expect(cursors).toEqual([null, 'page-two', 'page-two']);
    });
  });
}
