import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const salon = {
  name: 'Studio Lilia',
  slug: 'studio-lilia',
  city: 'Warszawa',
  postalCode: '00-001',
  addressLine: 'Jasna 1',
  phone: null,
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  languages: [],
};
const base = '**/v1/public/locations/' + salon.slug;
function reply(page: Page, url: string, json: unknown) {
  return page.route(url, (route) => route.fulfill({ json }));
}
async function openSalon(page: Page) {
  const hours = [{ start: '00:00', end: '24:00' }];
  await reply(page, '**/v1/public/locations?**', {
    items: [{ ...salon, todayHours: hours, distanceKm: null, rating: null, priceFromGrosze: null }],
    total: 1,
    page: 1,
    pageCount: 1,
    openNowCount: 1,
    specialtyCounts: {},
    languageCounts: {},
  });
  await reply(page, base, {
    ...salon,
    todayHours: { date: '2026-11-24', intervals: hours },
    openingHours: [],
    services: [],
    categories: [],
    photos: [],
    staff: [],
  });
  await reply(page, base + '/free-today', { staffIds: [] });
  await reply(page, base + '/reviews', { enabled: false, items: [] });
  await page.goto(app.url);
  await page.getByRole('button', { name: homeWords('pl').search, exact: true }).click();
  const card = page.getByRole('article', { name: salon.name });
  await card.getByRole('button', { name: t.catalog.open }).click();
}

test.use({ isMobile: true, locale: 'pl-PL' });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test(`voucher help and retry at ${width}px with 130% text`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const requests: string[] = [];
    await page.route(base + '/gift-vouchers/*', (route) => {
      requests.push(new URL(route.request().url()).pathname.split('/').pop()!);
      if (requests.length === 1) return route.abort();
      return route.fulfill({
        json: {
          code: 'ABCDEFGH',
          status: 'active',
          currency: 'PLN',
          balanceGrosze: 1500,
          amountGrosze: 5000,
          validUntil: null,
        },
      });
    });
    await openSalon(page);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button(t.salon.voucherTitle).click();
    const code = page.getByRole('textbox', { name: t.voucherCheck.code });
    await enlargeText(code, width);
    await expect(code).toHaveAttribute('placeholder', 'ABCD-EFGH');
    await expect(
      page.getByRole('heading', { name: t.voucherCheck.title, exact: true }),
    ).toBeVisible();
    await expect(page.getByText(t.voucherCheck.hint)).toBeVisible();
    await expect(code).toBeFocused();
    await page.setViewportSize({ width, height: 420 });
    await expect(code).toBeInViewport({ ratio: 0.99 });
    await expect(button(t.voucherCheck.check)).toBeInViewport({ ratio: 0.99 });
    await code.fill('abcd-efgh');
    await button(t.voucherCheck.check).click();
    await expect(code).toHaveAccessibleDescription(t.error.network);
    await expect(code).toBeInViewport({ ratio: 0.99 });
    await expect(page.getByRole('alert')).toBeInViewport({ ratio: 0.99 });
    await expect(button(t.retry)).toBeInViewport({ ratio: 0.99 });
    await expect(code).toHaveValue('abcd-efgh');
    await button(t.retry).click();
    const result = page.getByRole('status').filter({ hasText: t.voucherCheck.remaining });
    await expect(result).toContainText(/15\s*zł/);
    await expect(result.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '30');
    expect(requests).toEqual(['ABCD-EFGH', 'ABCD-EFGH']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}
