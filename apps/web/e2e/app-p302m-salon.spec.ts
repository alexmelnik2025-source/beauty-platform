import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { expectFits } from './app-audit-client-fixture';
import { mockBookingAccount } from './booking-account';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-27T10:00:00Z'));
  const base = '**/v1/public/locations/studio-m';
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await page.route(base, (r) =>
    r.fulfill({
      json: {
        slug: 'studio-m',
        name: 'Studio M',
        timezone: 'Europe/Warsaw',
        currency: 'PLN',
        addressLine: 'Polna 2',
        city: 'Warszawa',
        languages: [],
        categories: [],
        photos: [],
        openingHours: [],
        services: [],
        staff: [
          {
            id: 'a',
            displayName: 'Anna',
            languages: ['uk'],
            specialties: [],
            serviceIds: [],
            prices: [],
            rating: 4.5,
            reviewCount: 17,
          },
        ],
      },
    }),
  );
  await page.route(base + '/free-today', (r) =>
    r.fulfill({ json: { date: '2026-12-27', staffIds: ['a'] } }),
  );
  await page.route(base + '/reviews*', (r) =>
    r.fulfill({
      json: {
        enabled: true,
        count: 0,
        average: null,
        items: [],
        staff: [],
        stars: [0, 0, 0, 0, 0],
        nextBefore: null,
      },
    }),
  );
});

test('team button announces visible availability and rating at 200%', async ({ page }) => {
  await page.goto(app.url + '/pl/b/studio-m');
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expectFits(page.getByText(pl.salon.noServices, { exact: true }));
  await expectFits(page.getByText(pl.salonReviews.empty, { exact: true }));
  const tabs = page.getByRole('tablist').getByRole('tab');
  await expect(tabs).toHaveCount(4);
  for (const tab of await tabs.all()) {
    const box = (await tab.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  const person = page.getByRole('button', { name: /^Anna/ });
  await expectFits(person.getByText(pl.salon.freeToday));
  await expectFits(person.getByText(/4,5.*17/));
  await expect.soft(person).toHaveAccessibleName(`Anna, ${pl.salon.staffSpeaks}: ${pl.spoken.uk}`);
  await expect.soft(person).toHaveAccessibleDescription(new RegExp(pl.salon.freeToday));
  await expect.soft(person).toHaveAccessibleDescription(/4,5.*17/);
});

test('two immediate presses save a favorite once', async ({ page }) => {
  await mockBookingAccount(page);
  await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
  const writes: string[] = [];
  await page.route('**/v1/client/favorites/studio-m', (r) => {
    writes.push(r.request().method());
    return r.fulfill({ status: 204 });
  });
  await page.goto(app.url + '/pl/b/studio-m');
  await page.getByRole('button', { name: pl.favorites.add, exact: true }).evaluate((el) => {
    (el as HTMLElement).click();
    (el as HTMLElement).click();
  });
  await expect(page.getByRole('button', { name: pl.favorites.remove, exact: true })).toBeEnabled();
  expect(writes).toEqual(['PUT']);
  await page.getByRole('button', { name: pl.favorites.remove, exact: true }).click();
  await expect(page.getByRole('button', { name: pl.favorites.add, exact: true })).toBeEnabled();
  expect(writes).toEqual(['PUT', 'DELETE']);
});
