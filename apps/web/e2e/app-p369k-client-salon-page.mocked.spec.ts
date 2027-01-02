import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { mockMarketSalon, mockMarketCountries, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 800 }, isMobile: true });

const recent = { slug: 'studio-k', name: 'Studio K' };
const base = '**/v1/public/locations/' + recent.slug;
const service = {
  id: 'cut',
  name: 'Strzyżenie i ' + 'pielęgnacja'.repeat(9),
  durationMinutes: 45,
  priceGrosze: 9000,
  priceFromGrosze: 9000,
  priceToGrosze: 9000,
};
const member = {
  id: 'ola',
  displayName: 'Ola ' + 'Kowalska'.repeat(10),
  serviceIds: [service.id],
  languages: [],
  specialties: [],
  prices: [],
};
const product = {
  id: 'serum',
  name: 'Serum ' + 'regenerujące '.repeat(8).trim(),
  available: true,
  priceGrosze: 4200,
};
const review = {
  id: 'review',
  rating: 5,
  text: 'Polecam! ' + 'Bardzo staranne strzyżenie. '.repeat(7).trim(),
  createdAt: '2026-12-01T10:00:00Z',
};

async function openSalon(page: Page, status: number, empty: boolean) {
  await page.addInitScript(
    (salon) => localStorage.setItem('beauty.catalog.recent', JSON.stringify([salon])),
    recent,
  );
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await mockMarketSalon(page, recent);
  await mockMarketCountries(page);
  await page.route(base + '/products*', (r) =>
    r.fulfill({ json: salonStock(empty ? [] : [product]) }),
  );
  await page.route(base + '/reviews*', (r) =>
    r.fulfill({
      json: {
        enabled: true,
        count: empty ? 0 : 1,
        average: empty ? null : 5,
        stars: [0, 0, 0, 0, empty ? 0 : 1],
        staff: [],
        items: empty ? [] : [review],
        nextBefore: null,
      },
    }),
  );
  let reads = 0;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(base, async (r) => {
    reads++;
    if (reads === 1) return r.abort('connectionreset');
    if (reads === 2) {
      await pending;
      return r.fulfill({ status, json: { error: { code: 'REQUEST_FAILED' } } });
    }
    return r.fulfill({
      json: {
        ...recent,
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        city: 'Warszawa',
        categories: [],
        languages: [],
        photos: [],
        openingHours: [],
        services: empty ? [] : [service],
        staff: empty ? [] : [member],
      },
    });
  });
  await page.goto(app.url);
  const list = page.getByRole('group', { name: pl.catalog.recent });
  await list.getByRole('button', { name: recent.name }).click();
  const alert = page.getByRole('alert');
  const retry = page.getByRole('button', { name: pl.retry, exact: true });
  await expect(alert).toHaveText(pl.error.network);
  await enlargeText(page.getByText(pl.error.network));
  try {
    await retry.dblclick();
    await expect.poll(() => reads).toBe(2);
    await expect(retry).toHaveCount(0);
  } finally {
    release();
  }
  await expect(alert).toHaveText(pl.error.generic);
  await retry.click();
  await expect(page.getByRole('tablist')).toBeVisible();
  expect(reads).toBe(3);
  await expect(alert).toHaveCount(0);
}

async function select(page: Page, name: string) {
  const tab = page.getByRole('tab', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(tab).toBeInViewport({ ratio: 0.99 });
}

for (const status of [401, 409]) {
  test(
    'recent salon after ' + status + ': long services, team, reviews and product details',
    async ({ page }) => {
      await openSalon(page, status, false);
      await select(page, pl.salon.teamTab);
      const person = page.getByRole('button', { name: member.displayName, exact: true });
      await expect(person).toBeInViewport();
      await expectFits(person.getByText(member.displayName));
      await select(page, pl.salonReviews.title);
      const comment = page.getByText(review.text);
      await expect(comment).toBeInViewport();
      await expectFits(comment);
      await select(page, pl.shop.title);
      const card = page.getByRole('button', { name: /^Serum / });
      await expect(card).toBeInViewport();
      await expectFits(card);
      await card.click();
      await expectFits(page.getByRole('heading', { name: product.name, exact: true }));
      await page.getByRole('button', { name: pl.salon.back, exact: true }).click();
      await select(page, pl.salon.servicesTab);
      const cut = page.getByText(service.name, { exact: true });
      await expect(cut).toBeInViewport();
      await expectFits(cut);
    },
  );
}

test('empty salon after 500: no shop or staff, return to recent salons', async ({ page }) => {
  await openSalon(page, 500, true);
  await expect(page.getByRole('tab', { name: pl.shop.title, exact: true })).toHaveCount(0);
  await select(page, pl.salon.teamTab);
  await expect(page.getByRole('heading', { name: pl.salon.team, exact: true })).toHaveCount(0);
  await select(page, pl.salonReviews.title);
  await expect(page.getByText(pl.salonReviews.empty)).toBeInViewport();
  await select(page, pl.salon.servicesTab);
  await expect(page.getByText(pl.salon.noServices)).toBeInViewport();
  await page.getByRole('button', { name: pl.salon.back, exact: true }).click();
  await expect(
    page.getByRole('group', { name: pl.catalog.recent }).getByRole('button', { name: recent.name }),
  ).toHaveCount(1);
});
