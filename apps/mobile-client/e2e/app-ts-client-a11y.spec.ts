// Run from apps/web after exporting the client: pnpm exec playwright test -c ../mobile-client/e2e app-ts-client-a11y
import { serveApp } from '../../web/e2e/mobile-app';
import { mockBookingAccount } from '../../web/e2e/booking-account';
import { expect, test, type Locator } from '../../web/node_modules/@playwright/test';
import { DICTIONARIES } from '../src/i18n';
import { homeWords } from '../src/screens/homeWords';
import { catalogFilters } from '../src/locales/catalogFilters';
import { formatDay } from '../src/format';

const t = DICTIONARIES.pl;
let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ locale: 'pl', viewport: { width: 390, height: 844 }, isMobile: true });
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function button(root: Locator, name: string | RegExp) {
  const control = root.getByRole('button', { name, exact: true });
  await expect(control).toBeVisible();
  await expect(control).toHaveAttribute('aria-label', name);
  const box = await control.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  return control;
}

test('home, favorites and filtered salon search', async ({ page }) => {
  await mockBookingAccount(page);
  const salon = {
    slug: 'studio-ts',
    name: 'Studio TS',
    addressLine: 'Prosta 1',
    city: 'Warszawa',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    specialties: ['barber'],
    languages: ['pl'],
    todayHours: [],
    rating: null,
    reviewCount: 0,
    distanceKm: null,
    priceFromGrosze: null,
  };
  await page.route('**/v1/public/locations?*', (r) =>
    r.fulfill({
      json: {
        items: [salon],
        page: 1,
        pageCount: 1,
        total: 1,
        languageCounts: { pl: 1 },
        specialtyCounts: { barber: 1 },
        openNowCount: 0,
      },
    }),
  );
  await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
  let finishSaving!: () => void;
  const saving = new Promise<void>((resolve) => {
    finishSaving = resolve;
  });
  await page.route('**/v1/client/favorites/studio-ts', async (route) => {
    await saving;
    await route.fulfill({ json: {} });
  });
  await page.goto(app.url);
  const root = page.locator('body');
  await button(root, homeWords('pl').search);
  await button(root, salon.name);
  await expect(root.getByRole('button', { name: salon.name })).toHaveCount(1);
  await button(root, t.catalog.allKinds + ' ›');
  const heart = await button(root, t.favorites.add);
  await expect(heart).toHaveAccessibleDescription(salon.name);
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
  await heart.click();
  await expect(heart).toBeDisabled();
  finishSaving();
  const saved = await button(root, t.favorites.remove);
  await expect(saved).toHaveAccessibleDescription(salon.name);
  await expect(saved).toHaveAttribute('aria-pressed', 'true');
  await (await button(root, t.specialty.barber)).click();
  await expect(page.getByLabel(t.catalog.search, { exact: true })).toBeVisible();
  await button(root, t.catalog.open + ', ' + salon.name);
  const filters = await button(root, catalogFilters.pl.filters + ' (1)');
  await expect(filters).toHaveAttribute('aria-expanded', 'false');
  await filters.click();
  await expect(await button(root, t.specialty.barber + ' (1)')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await button(root, catalogFilters.pl.showResults + ' (1)');
});

test('service, specialist, day and time', async ({ page }) => {
  await mockBookingAccount(page);
  const base = '**/v1/public/locations/studio-ts';
  const date = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  await page.route(base, (r) =>
    r.fulfill({
      json: {
        slug: 'studio-ts',
        name: 'Studio TS',
        timezone: 'Europe/Warsaw',
        currency: 'PLN',
        categories: [],
        services: [
          {
            id: 'cut',
            name: 'Strzyżenie',
            categoryId: null,
            durationMinutes: 45,
            priceGrosze: 9000,
            priceFromGrosze: 9000,
            priceToGrosze: 9000,
          },
        ],
        staff: ['Ola', 'Jan'].map((displayName) => ({
          id: displayName,
          displayName,
          rating: null,
          reviewCount: 0,
          serviceIds: ['cut'],
          specialties: [],
          languages: [],
          prices: [{ serviceId: 'cut', priceGrosze: 9000 }],
        })),
      },
    }),
  );
  await page.route(base + '/availability?*', (r) =>
    r.fulfill({
      json: {
        slots: [
          {
            date,
            time: '11:00',
            start: date + 'T11:00:00Z',
            staffIds: ['Ola'],
            discountPercent: null,
          },
        ],
      },
    }),
  );
  await page.goto(app.url + '/pl/b/studio-ts?service=00000000-0000-4000-8000-000000000000');
  const root = page.locator('body');
  await (await button(root, /^Strzyżenie,.*45.*90/)).click();
  await button(root, t.salon.closePhoto);
  await button(root, t.book.next);
  await (await button(root, /^Ola,.*11:00.*90/)).click();
  await expect(await button(root, formatDay(date, 'pl'))).toHaveAttribute('aria-pressed', 'true');
  await expect(await button(root, '11:00')).toBeEnabled();
  await button(root, t.book.next);
});

test('profile settings expose the current summary preference', async ({ page }) => {
  await mockBookingAccount(page);
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({
      json: {
        id: 'booking-client',
        email: 'anna@example.com',
        locale: 'pl',
        receiveVisitSummary: false,
      },
    }),
  );
  await page.goto(app.url);
  await page.getByRole('tab', { name: t.visits.profile, exact: true }).click();
  const root = page.locator('body');
  const settings = await button(root, t.discovery.settings);
  await settings.click();
  await expect(settings).toHaveAttribute('aria-expanded', 'true');
  const summary = page.getByRole('switch', { name: t.visits.receiveVisitSummary });
  await expect(summary).toBeEnabled();
  const bounds = await summary.boundingBox();
  expect(bounds?.width).toBeGreaterThanOrEqual(44);
  expect(bounds?.height).toBeGreaterThanOrEqual(44);
  await expect(summary).not.toBeChecked();
  await button(root, t.visits.downloadData);
  await button(root, t.visits.signOut);
});
