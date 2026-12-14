import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { serveApp } from './mobile-app';

test.use({ locale: 'pl-PL', viewport: { width: 320, height: 844 }, isMobile: true });

test('leaving the catalogue cancels pagination and returning resumes it without duplicating salons', async ({
  page,
}) => {
  const salon = {
    slug: 'sfera',
    name: 'Studio Sfera',
    languages: [],
    todayHours: [],
    currency: 'PLN',
    timezone: 'Europe/Warsaw',
    latitude: null,
    longitude: null,
    rating: null,
    distanceKm: null,
    priceFromGrosze: null,
  };
  const second = { ...salon, slug: 'fika', name: 'Fika' };
  const base = '**/v1/public/locations';
  let details = 0;
  let availability = 0;
  await page.route(base + '?**', (route) => {
    const query = new URL(route.request().url()).searchParams;
    const pageNumber = Number(query.get('page'));
    const items = query.has('nearSalon') ? [] : [pageNumber === 1 ? salon : second];
    return route.fulfill({
      json: {
        items,
        total: 2,
        pageCount: 2,
        page: pageNumber,
        languageCounts: {},
        specialtyCounts: {},
        openNowCount: 0,
      },
    });
  });
  await page.route(base + '/sfera', (route) => {
    details++;
    return route.fulfill({
      json: {
        ...salon,
        todayHours: { date: '2026-11-30', intervals: [] },
        services: [],
        staff: [],
        photos: [],
        categories: [],
        openingHours: [],
      },
    });
  });
  await page.route(base + '/sfera/free-today', (route) => {
    availability++;
    return route.fulfill({ json: { staffIds: [] } });
  });
  await page.route(base + '/sfera/reviews', (route) =>
    route.fulfill({
      json: {
        enabled: false,
        count: 0,
        average: null,
        stars: [0, 0, 0, 0, 0],
        staff: [],
        items: [],
        nextBefore: null,
      },
    }),
  );
  const app = await serveApp('mobile-client');
  try {
    await page.goto(app.url);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button(homeWords('pl').search).click();
    const firstCard = page.getByRole('article', { name: salon.name });
    await expect(firstCard).toBeVisible();
    // Hold the first request for page two until the actual screen signal cancels it.
    await page.evaluate(() => {
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (new URL(String(input), location.href).searchParams.get('page') !== '2')
          return fetch(input, init);
        window.fetch = fetch;
        document.body.dataset.pagination = 'loading';
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              document.body.dataset.pagination = 'aborted';
              reject(new DOMException('Aborted', 'AbortError'));
            },
            { once: true },
          );
        });
      };
    });
    await button(pl.catalog.more).click();
    await expect(page.locator('body')).toHaveAttribute('data-pagination', 'loading');
    await firstCard.getByRole('button', { name: pl.catalog.open }).click();
    await expect(page.locator('body')).toHaveAttribute('data-pagination', 'aborted');
    await expect(page.getByText(pl.salon.noServices)).toBeVisible();
    await button(pl.salon.back).click();
    await expect(page.getByRole('article', { name: second.name })).toBeVisible();
    await expect(firstCard).toHaveCount(1);
    await firstCard.getByRole('button', { name: pl.catalog.open }).click();
    await expect(page.getByText(pl.salon.noServices)).toBeVisible();
    expect(details).toBe(1);
    expect(availability).toBe(1);
  } finally {
    app.server.close();
  }
});
