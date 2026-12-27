import { expect, test, type Page, type Locator } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { placeWords } from '../../mobile-client/src/screens/home/placeWords';
import { mockMarketSalon } from './market-fixture';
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
  slug: 'studio-ie',
  name: 'Pracownia Kosmetologiczna',
  city: 'Warszawa',
  addressLine: 'Konstantynopolitańska 120',
  specialties: ['hairdresser'],
  languages: ['pl'],
  rating: 4.9,
  reviewCount: 12345,
  currency: 'PLN',
  bookable: true,
  todayHours: [],
};
test.beforeEach(async ({ page }) => {
  await mockMarketSalon(page, salon);
  await page.route('**/v1/public/locations?*', (r) =>
    r.fulfill({
      json: {
        items: [{ ...salon, city: 'Warszawa, Praga-Południe' }],
        total: 1,
        page: 1,
        pageCount: 1,
        openNowCount: 0,
        languageCounts: { pl: 1 },
        specialtyCounts: { hairdresser: 1 },
      },
    }),
  );
});
test('long district and all categories stay within the screen at 200%', async ({ page }) => {
  await page.goto(app.url);
  await doubleText(page.getByText(homeWords('pl').search, { exact: true }));
  const location = page.getByRole('group', { name: homeWords('pl').location }).getByRole('button');
  await tap(location);
  const search = page.getByRole('textbox', { name: placeWords('pl').search });
  await fits(search);
  await search.fill('Praga');
  const district = 'Warszawa, Praga-Południe';
  await tap(button(page, district));
  await expect(location).toContainText(district);
  await fits(location);
  for (const label of [t.catalog.allKinds, ...Object.values(t.specialty)]) {
    const tile = button(page, label);
    const box = (await tile.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    await fits(tile);
  }
  await tap(button(page, t.specialty.cosmetologist));
  await expect(page.getByRole('searchbox', { name: t.catalog.search })).toBeVisible();
});
test('recommended salon and favorite are separately tappable at 200%', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'e2e-client'));
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ json: { email: 'client@example.test', locale: 'pl' } }),
  );
  await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/favorites/studio-ie', (r) => r.fulfill({ status: 204 }));
  await page.goto(app.url);
  await doubleText(page.getByText(homeWords('pl').search, { exact: true }));
  const section = page.getByRole('group', { name: t.discovery.recommended });
  const card = section.getByRole('button', { name: salon.name });
  const heart = button(page, t.favorites.add);
  await tap(heart);
  await fits(button(page, t.favorites.remove));
  await tap(card);
  await expect(page.getByRole('heading', { name: salon.name, exact: true })).toBeVisible();
});
