import { profileWords } from '../../mobile-client/src/screens/profile/words';
import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, LANGUAGE_NAMES, LOCALES, fill } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { expectAuditTextFits } from './audit-business';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function target(control: Locator) {
  await expect(control).toBeVisible();
  expect(
    await control.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return box.width >= 44 && box.height >= 44 && box.left >= -1 && box.right <= innerWidth + 1;
    }),
    control.toString(),
  ).toBe(true);
}

for (const locale of LOCALES) {
  const t = DICTIONARIES[locale];
  const person = { email: 'bh@example.test', locale, receiveVisitSummary: true };
  for (const width of [320, 390]) {
    test.describe(`BH · ${locale} · ${width}px`, () => {
      test.use({ locale, viewport: { width, height: 800 }, isMobile: true });
      test('empty profile, lost settings replies and sign-out at 130%', async ({ page }) => {
        const writes: unknown[] = [];
        let profile = { ...person };
        await page.route('**/v1/**', (route) => {
          const request = route.request();
          if (new URL(request.url()).pathname === '/v1/client/me') {
            if (request.method() === 'PATCH') {
              const patch = request.postDataJSON();
              writes.push(patch);
              if (writes.length === 5)
                return route.fulfill({
                  status: 400,
                  json: { error: { code: 'VALIDATION_ERROR', details: [{ path: 'locale' }] } },
                });
              if (writes.length === 1 || writes.length === 3) return route.abort();
              profile = { ...profile, ...patch };
            }
            return route.fulfill({ json: profile });
          }
          return route.fulfill({ json: { items: [], total: 0 } });
        });
        await page.goto(app.url);
        await openClientTab(page, 'profile');
        const panel = page.getByRole('tabpanel');
        const button = (name: string) => panel.getByRole('button', { name, exact: true });
        await expect(panel.getByText(t.discovery.emailCode)).toBeVisible();
        await expect(button(t.discovery.settings)).toHaveCount(0);
        await page.evaluate(() => localStorage.setItem('beauty.client.session', 'bh'));
        await page.reload();
        await openClientTab(page, 'profile');
        await enlargeText(panel.getByText(person.email), width);
        await panel.getByRole('tab', { name: t.favorites.tab }).click();
        await expectAuditTextFits(panel.getByText(t.favorites.empty));
        await target(button(t.catalog.title));
        await button(t.discovery.settings).click();
        const label = profileWords[locale].summary;
        const toggle = panel.getByRole('switch', { name: label });
        await target(toggle);
        await toggle.click();
        await expect(
          panel.getByRole('group').filter({ has: page.getByRole('switch', { name: label }) }),
        ).toHaveAccessibleDescription(t.error.network);
        await expect(toggle).toBeChecked();
        const retry = button(t.retry + ': ' + label);
        await target(retry);
        await retry.click();
        await expect(toggle).toBeEnabled();
        await expect(toggle).not.toBeChecked();
        await button(t.language).click();
        const next = locale === 'uk' ? 'en' : 'uk';
        const choice = button(next === 'uk' ? 'UA · ' + LANGUAGE_NAMES.uk : LANGUAGE_NAMES.en);
        await target(choice);
        await choice.click();
        const translated = DICTIONARIES[next];
        await expect(panel.getByRole('alert')).toHaveText(translated.error.network);
        await button(translated.retry).click();
        await expect(panel.getByRole('alert')).toHaveCount(0);
        await expect
          .poll(() => writes)
          .toEqual([
            { receiveVisitSummary: false },
            { receiveVisitSummary: false },
            { locale: next },
            { locale: next },
          ]);
        await button(translated.language).click();
        await button(
          locale === 'uk' ? 'UA · ' + LANGUAGE_NAMES.uk : LANGUAGE_NAMES[locale],
        ).click();
        const languageField = panel.getByRole('group').filter({
          has: page.getByRole('button', { name: t.language, exact: true }),
        });
        await expect(languageField).toHaveAccessibleDescription('! ' + t.badLanguage);
        await button(t.visits.signOut).click();
        await expect(panel.getByText(t.discovery.emailCode)).toBeVisible();
        await expect(page.getByText(person.email)).toHaveCount(0);
        await expect(panel.getByRole('switch')).toHaveCount(0);
      });

      test('nearby retry without location permission and salon tier at 130%', async ({ page }) => {
        const slug = 'bh-studio';
        const name = 'Platinum International';
        const neighbor = 'Studio ' + 'AleksandraKowalska'.repeat(4);
        const top = width === 320;
        let attempts = 0;
        await page.addInitScript(() => {
          localStorage.setItem('beauty.client.session', 'bh');
          Object.defineProperty(navigator, 'geolocation', {
            value: {
              getCurrentPosition(_ok: unknown, fail: (e: unknown) => void) {
                fail({ code: 1 });
              },
            },
          });
        });
        await page.route('**/v1/**', (route) => {
          const { pathname, searchParams } = new URL(route.request().url());
          const reply = (json: unknown) => route.fulfill({ json });
          if (pathname === '/v1/client/me') return reply(person);
          if (pathname === '/v1/client/loyalty')
            return reply({
              items: [
                {
                  enabled: true,
                  bookingSlug: slug,
                  tier: top ? { current: { name }, next: null } : null,
                },
              ],
            });
          if (pathname === '/v1/public/locations/' + slug)
            return reply({
              slug,
              name: 'Studio BH',
              city: 'Warszawa',
              addressLine: 'Jasna 2',
              currency: 'PLN',
              timezone: 'Europe/Warsaw',
              loyaltyEnabled: true,
              photos: [],
              languages: [],
              categories: [],
              services: [],
              openingHours: [],
              staff: [],
            });
          if (searchParams.get('nearSalon') === slug) {
            if (++attempts === 1) return route.abort();
            return reply({
              items: top
                ? [
                    {
                      slug: 'other',
                      name: neighbor,
                      city: 'Warszawa',
                      addressLine: 'Jasna 3',
                      distanceKm: 2,
                      priceFromGrosze: null,
                      timezone: 'Europe/Warsaw',
                      todayHours: [],
                    },
                  ]
                : [],
            });
          }
          return reply({ items: [], total: 0, enabled: false, staffIds: [] });
        });
        await page.goto(app.url + '/' + locale + '/b/' + slug);
        const title = page.getByRole('heading', { name: t.salon.nearbyTitle, exact: true });
        await enlargeText(title, width);
        await expectAuditTextFits(title);
        await expect(page.getByRole('alert')).toHaveText(t.error.network);
        const retry = page.getByRole('button', { name: t.retry, exact: true });
        await target(retry);
        await retry.click();
        await expect.poll(() => attempts).toBe(2);
        const label = fill(t.bonuses.tier, { name });
        const row = page.getByRole('button', { name: label, exact: true });
        if (top) {
          await target(row);
          await expect(row).toHaveAccessibleDescription(t.bonuses.tierTop);
          await expectAuditTextFits(row.getByText(label));
          const link = page.getByRole('link', { name: neighbor });
          await target(link);
          await expectAuditTextFits(link.getByText(neighbor));
          await expect(link).toHaveAccessibleDescription(/Jasna 3/);
        } else {
          await expect(title).toHaveCount(0);
          await expect(row).toHaveCount(0);
          await expect(page.getByText(t.bonuses.tierTop)).toHaveCount(0);
        }
      });
    });
  }
}
