import { expect, test, type Page, type Locator } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { marketWords } from '../../mobile-client/src/screens/marketWords';
import { recentMarketSalons, salonStock } from './market-fixture';
import { openClientTab } from './client-tabs';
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
  // The screen may still be changing its layout for the larger text and draw the item anew.
  await expect(() => item.scrollIntoViewIfNeeded({ timeout: 1_000 })).toPass({ timeout: 5_000 });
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
  slug: 'iris',
  name: 'Studio Iris',
  addressLine: 'Aleja Niepodległości 123',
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
test('salon address and specialty filters fit at 200%', async ({ page }) => {
  await page.route('**/v1/public/locations?*', (r) =>
    r.fulfill({
      json: {
        items: [salon],
        page: 1,
        total: 1,
        pageCount: 1,
        specialtyCounts: { brows_lashes: 1 },
        languageCounts: { pl: 1 },
        openNowCount: 1,
      },
    }),
  );
  await page.goto(app.url);
  await button(page, homeWords('pl').search).click();
  const address = page.getByRole('article', { name: salon.name }).getByText(/Aleja Niepodległości/);
  await doubleText(address);
  await fits(address);
  const search = page.getByRole('searchbox', { name: t.catalog.search });
  await expect
    .poll(() =>
      search.evaluate((el: HTMLInputElement) => {
        const style = getComputedStyle(el);
        const ctx = document.createElement('canvas').getContext('2d')!;
        ctx.font = style.fontSize + ' ' + style.fontFamily;
        return (
          el.clientWidth -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight) -
          ctx.measureText(el.placeholder).width
        );
      }),
    )
    .toBeGreaterThanOrEqual(0);
  await tap(page.getByTestId('catalog-filters'));
  await tap(button(page, t.specialty.brows_lashes + ' (1)'));
  await fits(button(page, t.catalog.bestRated));
  await tap(page.getByRole('button', { name: /^Pokaż wyniki/ }));
  await tap(button(page, t.specialty.brows_lashes + ' ×'));
  await fits(button(page, t.catalog.open + ', ' + salon.name));
});
test('a long market brand fits its button and can be cleared at 200%', async ({ page }) => {
  const w = marketWords.pl;
  const brand = 'Laboratorium Kosmetyków Naturalnych';
  await recentMarketSalons(page, { slug: 'iris', name: salon.name });
  await page.route('**/v1/public/locations/iris/products', (r) =>
    r.fulfill({
      json: salonStock([
        {
          id: 'oil',
          catalogProductId: 'oil',
          name: 'Olejek',
          brand,
          available: true,
          category: 'beard',
          priceGrosze: 2000,
        },
        {
          id: 'gel',
          catalogProductId: 'gel',
          name: 'Żel',
          brand: 'Forma',
          available: true,
          category: 'styling',
          priceGrosze: 3000,
        },
      ]),
    }),
  );
  await page.goto(app.url);
  await openClientTab(page, 'market');
  await doubleText(page.getByRole('heading', { name: 'Market', exact: true }));
  await expect(page.getByText('Olejek', { exact: true })).toHaveCSS('-webkit-line-clamp', 'none');
  await tap(button(page, t.shop.all));
  await tap(button(page, w.brand));
  const selected = button(page, w.brand + ', ' + brand);
  await tap(selected);
  await expect(button(page, w.save + ': Żel')).toHaveCount(0);
  await fits(selected.getByText(brand));
  await tap(selected);
  await tap(button(page, w.brand + ', ' + t.shop.all));
  await expect(button(page, w.save + ': Żel')).toBeVisible();
});
