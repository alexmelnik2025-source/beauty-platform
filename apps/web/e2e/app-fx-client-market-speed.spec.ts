import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { marketWords } from '../../mobile-client/src/screens/marketWords';
import { recentMarketSalons, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({
  locale: 'pl-PL',
  isMobile: true,
  geolocation: { latitude: 52.2, longitude: 21 },
  permissions: ['geolocation'],
});

test('Market shares one distance query for two branches and retries once after disconnect', async ({
  page,
}) => {
  const branches = ['park', 'river'].map((slug, i) => ({
    slug,
    name: 'Studio',
    distanceKm: 2 - i,
  }));
  await recentMarketSalons(page, ...branches);
  let queries = 0;
  await page.route('**/v1/**', (route) => {
    const url = new URL(route.request().url());
    if (
      url.pathname.endsWith('/locations') &&
      url.searchParams.get('q') === 'Studio' &&
      url.searchParams.has('near')
    ) {
      queries++;
      if (queries === 1) return route.abort('connectionreset');
      return route.fulfill({ json: { items: branches } });
    }
    for (const [i, branch] of branches.entries()) {
      if (url.pathname.endsWith('/' + branch.slug + '/products'))
        return route.fulfill({
          json: salonStock([
            {
              id: branch.slug,
              catalogProductId: 'oil',
              name: 'Oil',
              category: 'beard',
              available: true,
              priceGrosze: 1000 + i * 100,
            },
          ]),
        });
      if (url.pathname.endsWith('/' + branch.slug))
        return route.fulfill({ json: { addressLine: branch.slug } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.navigation.market, exact: true }).click();
  await page.getByRole('button', { name: /^Oil,/ }).click();
  const offers = page.getByRole('radio');
  await expect(offers).toHaveCount(2);
  const w = marketWords.pl;
  const nearest = page.getByRole('button', { name: w.nearest, exact: true });
  await nearest.click();
  await expect(page.getByText(w.noDistance)).toBeVisible();
  expect(queries).toBe(1);
  await nearest.click();
  await expect(offers.first()).toContainText('river');
  await expect(offers.last()).toContainText('park');
  await offers.first().click();
  await expect(offers.first()).toBeChecked();
  await expect(page.getByText(w.noDistance)).toHaveCount(0);
  expect(queries).toBe(2);
});
