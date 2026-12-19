import { profileWords } from '../../mobile-client/src/screens/profile/words';
import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { auditLocales, enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function fits(control: Locator, target = true) {
  await expect(control).toBeVisible();
  const bounds = await control.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return {
      inside: rect.left >= -1 && rect.right <= innerWidth + 1,
      fits: el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
      target: rect.width >= 44 && rect.height >= 44,
    };
  });
  expect(bounds.inside && bounds.fits).toBe(true);
  if (target) expect(bounds.target).toBe(true);
}

for (const locale of auditLocales) {
  test.describe(locale, () => {
    test.use({ locale, isMobile: true });
    for (const width of [320, 390]) {
      test(`profile to favorites, salon reviews and voucher at ${width}px, 130%`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 800 });
        const t = DICTIONARIES[locale];
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const tab = (name: string) => page.getByRole('tab', { name, exact: true });
        const reply = (path: string, json: unknown) =>
          page.route('**/v1/' + path, (r) => r.fulfill({ json }));
        await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'av-client'));
        // Keep the synthetic session isolated from the real API in the serial CI project.
        await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
        await reply('client/me/contact', { name: 'Anna', phone: null });
        let saves = 0;
        await page.route('**/v1/client/me', (route) => {
          if (route.request().method() === 'PATCH' && ++saves === 1) return route.abort();
          return route.fulfill({
            json: { email: 'av@example.test', locale, receiveVisitSummary: saves < 2 },
          });
        });
        for (const path of ['appointments?scope=*', 'waitlist', 'loyalty'])
          await reply('client/' + path, { items: [] });
        await reply('client/me/summary', {
          completed: 0,
          salons: 0,
          firstVisitAt: null,
          spent: [],
        });
        const salon = {
          name: 'Studio AV',
          slug: 'studio-av',
          city: 'Warszawa',
          postalCode: '00-001',
          addressLine: 'Jasna 1',
          timezone: 'Europe/Warsaw',
          languages: [],
          currency: 'PLN',
        };
        const favorite = {
          ...salon,
          name: 'Studio Aleksandra Nowak Warszawa Centrum',
          bookable: false,
          addedAt: '2026-12-17T10:00:00Z',
          todayHours: [],
        };
        let removed = false;
        await page.route('**/v1/client/favorites', (r) =>
          r.fulfill({ json: { items: removed ? [] : [favorite] } }),
        );
        await page.route('**/v1/client/favorites/' + favorite.slug, (r) => {
          expect(r.request().method()).toBe('DELETE');
          removed = true;
          return r.fulfill({ status: 204 });
        });
        const base = 'public/locations/' + salon.slug;
        await reply('public/locations?*', {
          items: [
            { ...salon, todayHours: [], rating: null, priceFromGrosze: null, distanceKm: null },
          ],
          page: 1,
          pageCount: 1,
          total: 1,
          openNowCount: 0,
          specialtyCounts: {},
          languageCounts: {},
        });
        await reply(base, {
          ...salon,
          todayHours: { date: '2026-12-17', intervals: [] },
          openingHours: [],
          categories: [],
          services: [],
          staff: [],
          photos: [],
        });
        await reply(base + '/free-today', { staffIds: [] });
        await reply(base + '/reviews', {
          enabled: true,
          average: null,
          count: 0,
          stars: [0, 0, 0, 0, 0],
          staff: [],
          items: [],
          nextBefore: null,
        });
        await page.route('**/v1/' + base + '/reviews', (r) => r.abort(), { times: 1 });
        await page.route('**/v1/' + base + '/gift-vouchers/NONE', (r) =>
          r.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } }),
        );
        await reply(base + '/gift-vouchers/PAST', {
          status: 'expired',
          validUntil: '2025-12-17',
          balanceGrosze: 2000,
          amountGrosze: 5000,
          currency: 'PLN',
        });
        await page.route('**/v1/' + base + '/gift-vouchers/PAST', (r) => r.abort(), { times: 1 });
        await page.goto(app.url);
        await tab(t.visits.profile).click();
        const settings = button(t.discovery.settings);
        await enlargeText(settings.getByText(profileWords[locale].consents), width);
        await fits(settings);
        await settings.click();
        const toggle = page.getByRole('switch', { name: profileWords[locale].summary });
        await fits(toggle);
        await toggle.click();
        await expect(page.getByRole('group').filter({ has: toggle })).toHaveAccessibleDescription(
          t.error.network,
        );
        await expect(toggle).toBeChecked();
        const retry = button(t.retry + ': ' + profileWords[locale].summary);
        await fits(retry);
        await retry.click();
        await expect(toggle).not.toBeChecked();
        await expect(toggle).toBeEnabled();
        await tab(t.favorites.tab).click();
        const card = page.getByRole('article', { name: favorite.name });
        await fits(card.getByRole('heading'), false);
        await fits(card.getByText(t.favorites.notBookable), false);
        await card.getByRole('button', { name: t.catalog.more }).click();
        const remove = button(t.favorites.remove + ': ' + favorite.name);
        await fits(remove);
        await remove.click();
        await fits(page.getByText(t.favorites.empty, { exact: true }), false);
        await fits(button(t.catalog.title));
        await button(t.catalog.title).click();
        await page
          .getByRole('article', { name: salon.name })
          .getByRole('button', { name: t.catalog.open })
          .click();
        const region = page.getByRole('region', { name: t.salonReviews.title });
        await expect(region.getByRole('alert')).toHaveText(t.error.network);
        await region.getByRole('button', { name: t.retry }).click();
        await fits(region.getByText(t.salonReviews.empty), false);
        await button(t.salon.voucherTitle).click();
        const field = page.getByRole('textbox', { name: t.voucherCheck.code });
        await fits(field);
        const check = button(t.voucherCheck.check);
        await fits(check);
        await field.fill('NONE');
        await check.click();
        await expect(field).toHaveAccessibleDescription('! ' + t.voucherCheck.notFound);
        await expect(field).toBeFocused();
        await field.fill('PAST');
        await expect(field).toHaveAccessibleDescription('');
        await check.click();
        await expect(field).toHaveAccessibleDescription(t.error.network);
        await expect(field).toHaveValue('PAST');
        await button(t.retry).click();
        const expired = page.getByRole('status').filter({ hasText: t.voucherCheck.statusExpired });
        await fits(expired, false);
        await expect(field).toHaveAccessibleDescription(
          new RegExp(t.voucherCheck.statusExpired + '.*2025'),
        );
        await expect(expired).not.toContainText(t.voucherCheck.payAtSalon);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      });
    }
  });
}
