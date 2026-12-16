import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { enlargeText } from './app-audit-client-fixture';
import { mockMarketSalon, recentMarketSalons } from './market-fixture';
import { serveApp } from './mobile-app';

const salon = {
  slug: 'studio-warszawa',
  name: 'Studio przy placu Zamkowym',
  addressLine: 'Plac Zamkowy 4',
  city: 'Warszawa',
  languages: ['pl'],
  specialties: ['hairdresser'],
  rating: 4.8,
  reviewCount: 22,
  todayHours: [],
  currency: 'PLN',
  bookable: true,
};

async function expectReadable(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 0.99 });
  const clipped = await control.evaluate((root) => {
    const box = root.getBoundingClientRect();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const clipped: string[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      for (const word of (node.textContent ?? '').matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        if (
          Array.from(range.getClientRects()).some(
            (rect) =>
              rect.left < box.left - 1 ||
              rect.right > box.right + 1 ||
              rect.top < box.top - 1 ||
              rect.bottom > box.bottom + 1,
          )
        )
          clipped.push(word[0]);
      }
    }
    return clipped;
  });
  expect(clipped).toEqual([]);
}

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const locale of ['pl', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(`${locale} at ${width}px`, () => {
      test.use({ locale, viewport: { width, height: 844 }, isMobile: true });
      test('home at 130% opens the selected specialty and salon', async ({ page }) => {
        const words = homeWords(locale);
        const t = DICTIONARIES[locale];
        await mockMarketSalon(page, salon);
        await recentMarketSalons(page, { slug: salon.slug, name: salon.name });
        await page.route('**/v1/public/photos/home', (route) =>
          route.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="80"><rect width="40" height="80"/></svg>',
          }),
        );
        await page.route('**/v1/public/locations?*', (route) =>
          route.fulfill({
            json: {
              items: [{ ...salon, photoUrl: '/v1/public/photos/home' }],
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
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await enlargeText(page.getByText(words.search, { exact: true }), width);
        await expect(page.getByText(t.shop.title, { exact: true })).toHaveCount(0);
        await expect(page.getByText(t.shipping.pickup, { exact: true })).toHaveCount(0);
        const recent = page
          .getByRole('group', { name: t.catalog.recent })
          .getByRole('button', { name: salon.name, exact: true });
        const photo = recent.locator('img[src$="/photos/home"]');
        await expect(photo).toHaveJSProperty('naturalWidth', 40);
        const frame = photo.locator('..');
        await expect(frame.locator('div').first()).toHaveCSS('background-size', 'cover');
        expect(await frame.boundingBox()).toEqual(await frame.locator('..').boundingBox());
        expect((await frame.boundingBox())!.width).toBe((await recent.boundingBox())!.width);
        await expectReadable(page.getByRole('group', { name: words.location, exact: true }));
        await expectReadable(button(words.search));
        for (const label of [t.catalog.allKinds, ...Object.values(t.specialty)]) {
          await expectReadable(button(label));
        }
        await button(t.specialty.hairdresser).click();
        await expect(button(t.specialty.hairdresser + ' ×')).toHaveAttribute(
          'aria-pressed',
          'true',
        );
        await button(t.salon.back).click();
        const card = page
          .getByRole('group', { name: t.discovery.recommended })
          .getByRole('button', { name: salon.name, exact: true });
        await expectReadable(card);
        await card.click();
        await expect(page.getByRole('heading', { name: salon.name, exact: true })).toBeVisible();
      });
    });
  }
}
