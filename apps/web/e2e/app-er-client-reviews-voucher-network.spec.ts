import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { mockMarketSalon, recentMarketSalons } from './market-fixture';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const salon = { slug: 'er-studio', name: 'Studio Iris' };
const base = '**/v1/public/locations/' + salon.slug;
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true });
    test('retry overlapping review pages and distinguish an offline voucher from a missing one', async ({
      page,
    }) => {
      await mockMarketSalon(page, salon);
      await recentMarketSalons(page, salon);
      const first = {
        id: 'one',
        rating: 5,
        text: 'Świetna fryzura',
        createdAt: '2026-12-22T12:00:00Z',
      };
      const second = { ...first, id: 'two', text: 'Polecam salon' };
      const reviews = { enabled: true, count: 2, average: 5, stars: [0, 0, 0, 0, 2], staff: [] };
      for (const more of [false, true]) {
        const url = base + '/reviews' + (more ? '?before=one' : '');
        await page.route(url, (route) =>
          route.fulfill({
            json: {
              ...reviews,
              items: more ? [first, second] : [first],
              nextBefore: more ? null : 'one',
            },
          }),
        );
        await page.route(url, (route) => route.abort(), { times: 1 });
      }
      const voucher = base + '/gift-vouchers/IRIS1234';
      await page.route(voucher, (route) =>
        route.fulfill({ status: 404, json: { message: 'Not found' } }),
      );
      await page.route(voucher, (route) => route.abort(), { times: 1 });
      await page.goto(app.url);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page
        .getByRole('group', { name: t.catalog.recent })
        .getByRole('button', { name: salon.name })
        .click();
      const panel = page.getByRole('region', { name: t.salonReviews.title });
      const retry = panel.getByRole('button', { name: t.retry });
      await expect(panel.getByRole('alert')).toHaveText(t.error.network);
      await expect(panel.getByText(t.salonReviews.empty)).toHaveCount(0);
      await retry.click();
      await panel.getByRole('button', { name: t.salonReviews.more }).click();
      await expect(panel.getByRole('alert')).toHaveText(t.error.network);
      await expect(panel.getByText(first.text)).toBeVisible();
      await retry.click();
      await expect(panel.getByText(second.text)).toBeVisible();
      await expect(panel.getByText(first.text)).toHaveCount(1);
      await page.getByRole('tab', { name: t.salon.about, exact: true }).click();
      await button(t.salon.voucherTitle).click();
      const code = page.getByRole('textbox', { name: t.voucherCheck.code });
      await code.fill('IRIS1234');
      await button(t.voucherCheck.check).click();
      await expect(code).toHaveAccessibleDescription(t.error.network);
      await expect(code).toHaveValue('IRIS1234');
      await button(t.retry).click();
      await expect(code).toHaveAccessibleDescription('! ' + t.voucherCheck.notFound);
      await expect(code).toHaveValue('IRIS1234');
    });
  });
}
