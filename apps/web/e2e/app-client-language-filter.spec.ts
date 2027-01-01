import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { SPOKEN_ORDER } from '../../mobile-client/src/staffLanguageCodes';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ locale: 'pl' });

for (const width of [320, 390])
  test(
    'every spoken language can be found and chosen in the filters at ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 780 });
      await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
      const asked: (string | null)[] = [];
      await page.route('**/v1/public/locations?**', (r) => {
        asked.push(new URL(r.request().url()).searchParams.get('language'));
        return r.fulfill({
          json: {
            items: [
              {
                slug: 'one',
                name: 'Studio Jeden',
                addressLine: 'Jasna 12',
                postalCode: '00-001',
                city: 'Warszawa',
                timezone: 'Europe/Warsaw',
                currency: 'PLN',
                languages: SPOKEN_ORDER,
                todayHours: [],
                rating: null,
                distanceKm: null,
                priceFromGrosze: null,
                latitude: null,
                longitude: null,
              },
            ],
            page: 1,
            total: 1,
            pageCount: 1,
            specialtyCounts: { barber: 1 },
            // The worst case: each of the languages is spoken somewhere.
            languageCounts: Object.fromEntries(SPOKEN_ORDER.map((code) => [code, 1])),
            openNowCount: 0,
          },
        });
      });
      await page.goto(app.url);
      await page.getByRole('button', { name: homeWords('pl').search, exact: true }).click();
      await page.getByTestId('catalog-filters').click();
      const chip = (code: (typeof SPOKEN_ORDER)[number]) =>
        page.getByRole('button', { name: t.spoken[code] + ' (1)', exact: true });
      await expect(chip('pl')).toHaveText('PL (1)');
      await expect(chip('tr')).toHaveText(t.spoken.tr + ' (1)');
      await page.screenshot({ path: 'e2e/screenshots/language-filter-' + width + '.png' });
      for (const code of SPOKEN_ORDER) {
        const box = (await chip(code).boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
      await chip('tr').click();
      await expect(chip('tr')).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(() => asked.at(-1)).toBe('tr');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    },
  );
