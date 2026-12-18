import { expect, test, type Route } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { enlargeText } from './app-audit-client-fixture';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const items = Array.from({ length: 500 }, (_, i) => ({
  slug: 'bm-' + i,
  name: i ? 'Studio ' + i : 'Studio ' + 'Aleksandra'.repeat(7),
  city: 'Warszawa',
  addressLine: 'ul. ' + 'Konstantynopolitańska'.repeat(4) + ' 12',
  specialties: ['barber'],
  rating: i ? 4.7 : null,
  reviewCount: i ? 12 : 0,
  photoUrl: i === 1 ? '/v1/public/photos/missing' : null,
}));
function directory(list: typeof items) {
  return {
    json: {
      items: list,
      total: list.length,
      page: 1,
      pageCount: 1,
      openNowCount: 0,
      languageCounts: {},
      specialtyCounts: {},
    },
  };
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(locale + ' at ' + width, () => {
      test.use({ locale, viewport: { width, height: 844 }, isMobile: true });
      test('home keeps the first six in order and readable at 130% after returning', async ({
        page,
      }) => {
        const t = DICTIONARIES[locale];
        await page.route('**/v1/public/photos/missing', (route) => route.abort());
        await page.route('**/v1/public/locations?*', (route) => route.fulfill(directory(items)));
        await page.goto(app.url);
        const section = page.getByRole('group', { name: t.discovery.recommended, exact: true });
        const cards = section.getByRole('button', { name: /^Studio / });
        const order = () =>
          cards.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
        const expected = items.slice(0, 6).map((item) => item.name);
        await expect(cards).toHaveCount(6);
        await enlargeText(page.getByText(homeWords(locale).search, { exact: true }), width);
        expect(await order()).toEqual(expected);
        const first = cards.first();
        await expect(first).toHaveAccessibleDescription(
          new RegExp(items[0]!.addressLine + ', Warszawa.*' + t.specialty.barber),
        );
        await expect(first).not.toContainText('★');
        await expect(first).not.toContainText(/undefined|NaN|specialty\./);
        const heart = section.getByRole('button', { name: t.favorites.add, exact: true }).first();
        await expect(heart).toHaveAccessibleDescription(items[0]!.name);
        const placeholder = first.getByText(items[0]!.name, { exact: true }).first();
        const badge = first.getByText(t.discovery.recommended, { exact: true });
        const icons = [
          homeWords(locale).search,
          t.catalog.allKinds,
          ...Object.values(t.specialty),
        ].map((name) => page.getByRole('button', { name, exact: true }));
        for (const control of icons) {
          await expect(control.locator('img')).toHaveCount(1);
          await expect(control.getByRole('img')).toHaveCount(0);
        }
        const location = page
          .getByRole('group', { name: homeWords(locale).location, exact: true })
          .getByRole('button');
        for (const control of [heart, first, location, ...icons]) {
          const box = (await control.boundingBox())!;
          expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        }
        const label = (await badge.boundingBox())!;
        expect((await placeholder.boundingBox())!.y).toBeGreaterThanOrEqual(label.y + label.height);
        expect(await first.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await expect(cards.nth(1).getByText(items[1]!.name, { exact: true })).toHaveCount(2);
        await cards.last().scrollIntoViewIfNeeded();
        await expect(cards.last()).toBeInViewport();
        await openClientTab(page, 'profile');
        await openClientTab(page, 'home');
        await expect(cards).toHaveCount(6);
        expect(await order()).toEqual(expected);
      });
    });
  }
}

test('offline, lost reply, retry and empty directory', async ({ page }) => {
  const t = DICTIONARIES.pl;
  await page.clock.install();
  const requests: Route[] = [];
  await page.route('**/v1/public/locations?*', (route) => {
    requests.push(route);
  });
  await page.goto(app.url);
  const section = page.getByRole('group', { name: t.discovery.recommended, exact: true });
  const retry = section.getByRole('button', { name: t.retry, exact: true });
  await expect.poll(() => requests.length).toBe(1);
  await requests[0]!.abort('internetdisconnected');
  await expect(section.getByText(t.error.network)).toBeVisible();
  await retry.click();
  await expect.poll(() => requests.length).toBe(2);
  await expect(section.getByRole('status')).toHaveText(t.loading);
  await page.clock.fastForward(31000);
  await expect(section.getByText(t.error.network)).toBeVisible();
  await retry.click();
  await expect.poll(() => requests.length).toBe(3);
  await requests[2]!.fulfill(directory([]));
  await expect(section.getByRole('status')).toHaveText(t.discovery.noRecommendations);
  await expect(retry).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: homeWords('pl').search, exact: true }),
  ).toBeEnabled();
});
