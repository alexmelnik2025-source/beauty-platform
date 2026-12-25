import { expect, test, type Page } from '@playwright/test';
import { publicSalonSlugs } from '../lib/seo';

const salon = {
  slug: 'c58',
  name: 'C58',
  timezone: 'Asia/Tokyo',
  todayHours: [{ start: '10:00', end: '24:00' }],
  languages: [],
  latitude: null,
  longitude: null,
  distanceKm: null,
  rating: null,
  reviewCount: 0,
  priceFromGrosze: 12300,
  currency: 'EUR',
  city: 'Tokyo',
  addressLine: 'Street',
  postalCode: '123',
};
async function directory(page: Page) {
  await page.route('https://tile.openstreetmap.org/**', (r) => r.abort());
  await page.route('**/v1/public/locations?*', (r) => {
    const tomorrow = Date.parse('2026-01-05T15:00:00Z');
    return page
      .evaluate(() => Date.now())
      .then((now) => {
        const closed = now >= tomorrow;
        const items =
          closed && r.request().url().includes('openNow=true')
            ? []
            : [{ ...salon, todayHours: closed ? [] : salon.todayHours }];
        return r.fulfill({
          json: {
            items,
            total: items.length,
            openNowCount: closed ? 0 : 1,
            specialtyCounts: {},
            languageCounts: {},
            pageCount: 1,
          },
        });
      });
  });
}
test.use({ viewport: { width: 320, height: 740 } });
for (const filtered of [false, true]) {
  test(
    'Tokyo midnight updates ' + (filtered ? 'the open filter' : 'the card'),
    async ({ page }) => {
      await page.clock.install({ time: new Date('2026-01-05T14:58:00Z') });
      await directory(page);
      await page.goto('/pl/salons' + (filtered ? '?openNow=1' : ''));
      await page.addStyleTag({ content: 'html {font-size:200% !important}' });
      const status = page.locator('.directory-salon .open-status');
      await expect(status).toHaveAttribute('data-open', 'true');
      await page.clock.fastForward(125000);
      if (filtered) await expect(page.locator('.directory-salon')).toHaveCount(0);
      else await expect(status).toHaveAttribute('data-open', 'false');
    },
  );
}
test('Back restores the search after visiting a salon', async ({ page }) => {
  await directory(page);
  await page.goto('/pl/salons');
  await expect(page.locator('.directory-salon')).toBeVisible();
  const search = page.getByRole('searchbox');
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('q=Tokyo')),
    search.fill('Tokyo'),
  ]);
  await page.locator('.directory-salon h2 a').scrollIntoViewIfNeeded();
  const y = await page.evaluate(() => window.scrollY);
  await page.locator('.directory-salon h2 a').click();
  await page.waitForURL('**/pl/b/c58');
  await page.goBack();
  await expect(search).toHaveValue('Tokyo');
  await expect(page.locator('.directory-salon')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);
});
test('a salon leaving the public directory disappears from the next sitemap', async () => {
  const original = globalThis.fetch;
  let visible = true;
  let cached: Response | undefined;
  try {
    globalThis.fetch = async (_, options) => {
      if (options?.next?.revalidate && cached) return cached.clone();
      cached = Response.json({ items: visible ? [{ slug: 'c58' }] : [], pageCount: 1 });
      return cached.clone();
    };
    expect(await publicSalonSlugs()).toEqual(['c58']);
    visible = false;
    expect(await publicSalonSlugs()).toEqual([]);
  } finally {
    globalThis.fetch = original;
  }
});
test('the expanded salon profile moves Today to the new weekday at local midnight', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-01-05T14:58:00Z') });
  await salonProfile(page);
  await page.goto('/pl/b/c58');
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  await page.getByText('O salonie', { exact: true }).first().click();
  const summary = page.locator('.opening-hours summary');
  await expect(summary).toContainText('10:00–24:00');
  await summary.click();
  await page.clock.fastForward(125000);
  await expect(summary).toContainText('09:00–14:00');
  await expect(page.locator('tr[data-today=true]')).toContainText('wtorek');
});
test('legal text does not activate markup or script links', async ({ page }) => {
  await page.route('**/v1/public/locations/c58/legal', (r) =>
    r.fulfill({
      json: {
        name: 'C58',
        updatedAt: '2026-01-05',
        bookingTerms: '<b>Text</b> [click](javascript:alert(1)) https://example.org',
      },
    }),
  );
  await page.goto('/en/b/c58/regulamin');
  await expect(page.locator('.markdown')).toContainText('<b>Text</b>');
  await expect(page.locator('.markdown a')).toHaveAttribute('href', 'https://example.org');
});

test('denied location still allows a city search', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'geolocation', {
      value: { getCurrentPosition: (_: unknown, fail: () => void) => fail() },
    }),
  );
  await directory(page);
  await page.goto('/pl/salons?near=1');
  await expect(
    page.getByText('Nie udało się ustalić Twojej lokalizacji.', { exact: false }),
  ).toBeVisible();
  const search = page.getByRole('searchbox');
  await search.fill('To');
  const response = page.waitForResponse((r) => r.url().includes('q=Tokyo'));
  await search.fill('Tokyo');
  expect((await response).url()).not.toContain('near=');
  await expect(page.locator('.directory-salon')).toContainText('Tokyo');
});

async function salonProfile(page: Page) {
  await page.route('**/v1/public/locations/c58', (r) =>
    r.fulfill({
      json: {
        ...salon,
        photos: [],
        categories: [],
        serviceCategories: [],
        services: [],
        staff: [],
        todayHours: { date: '2026-01-05', intervals: salon.todayHours },
        openingHours: [
          { weekday: 1, intervals: salon.todayHours },
          { weekday: 2, intervals: [{ start: '09:00', end: '14:00' }] },
        ],
      },
    }),
  );
}

test('Albanian weekdays are readable without browser support for sq-AL', async ({ page }) => {
  await salonProfile(page);
  await page.goto('/sq/b/c58');
  const about = page.locator('summary').filter({ has: page.locator('.open-status') });
  await about.click();
  await page.locator('.opening-hours summary').click();
  await expect(page.locator('.opening-hours th')).toHaveText(['e hënë', 'e martë']);
});
