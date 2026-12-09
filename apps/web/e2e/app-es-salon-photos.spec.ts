import { expect, test, type Route } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { openBusinessMenu, serveApp } from './mobile-app';

const salon = {
  id: 'salon',
  name: 'Studio Fryzjerskie Aleksandry Kowalskiej w Warszawie',
  city: 'Warszawa',
  addressLine: 'Bema 91',
  postalCode: '01-233',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  defaultLocale: 'pl',
  slug: 'studio-es',
  version: 1,
  onlineBookingEnabled: false,
  email: null,
  phone: null,
  latitude: null,
  longitude: null,
  drinks: [],
  languages: [],
  minLeadMinutes: 0,
  bookingHorizonDays: 30,
  clientCancelDeadlineMinutes: 0,
  slotStepMinutes: 15,
};

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 700 }, isMobile: true, locale: 'pl-PL' });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());

for (const role of ['owner', 'manager'] as const) {
  test(role + ' can retry a failed photo list from the open salon settings', async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem('beauty.business.refreshToken', 'test-session'),
    );
    let reads = 0;
    await page.route('**/v1/**', (route: Route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.endsWith('/photos')) {
        reads++;
        return reads === 1 ? route.abort('connectionreset') : route.fulfill({ json: [] });
      }
      const replies: Record<string, unknown> = {
        '/v1/auth/refresh': { accessToken: 'test-session' },
        '/v1/me': { user: { id: 'user' }, organizations: [{ id: 'org', name: salon.name, role }] },
        '/v1/organizations/org/locations': [salon],
        '/v1/organizations/org/locations/salon': salon,
        '/v1/organizations/org/locations/salon/calendar': {
          location: salon,
          staff: [],
          appointments: [],
        },
      };
      return Object.hasOwn(replies, pathname)
        ? route.fulfill({ json: replies[pathname] })
        : route.fulfill({ status: 404, json: {} });
    });
    await page.goto(app.url);
    await openBusinessMenu(page, pl.navigation.settings);
    await page.getByRole('button', { name: pl.salon.photos, exact: true }).click();
    await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
      pl.offline.title,
    );
    await expect(page.getByText(pl.salon.photosNone)).toHaveCount(0);
    await page.getByRole('button', { name: pl.offline.retry, exact: true }).click();
    await expect(page.getByText(pl.salon.photosNone)).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(reads).toBe(2);
  });
}
