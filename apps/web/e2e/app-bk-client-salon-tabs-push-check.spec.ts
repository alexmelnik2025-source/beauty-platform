import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { auditLocales, enlargeText, expectFits } from './app-audit-client-fixture';
import { expectAuditTextFits } from './audit-business';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function target(control: Locator) {
  await expectFits(control);
  const box = await control.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
}

for (const locale of auditLocales) {
  test.describe(locale, () => {
    test.use({ locale, isMobile: true, viewport: { width: 320, height: 720 } });
    test('salon tabs and actions without phone or address at 130%', async ({ page }) => {
      const t = DICTIONARIES[locale];
      const { staff } = await mockBookingSteps(page);
      const base = '**/v1/public/locations/studio-nz';
      await page.route('**/v1/public/locations?*', (r) =>
        r.fulfill({ json: { items: [], total: 0 } }),
      );
      await page.route('**/v1/client/me', (r) =>
        r.fulfill({ json: { id: 'bk', email: 'bk@example.test', locale } }),
      );
      await page.route(base, (r) =>
        r.fulfill({
          json: {
            name: 'Studio BK',
            slug: 'studio-nz',
            currency: 'PLN',
            timezone: 'Europe/Warsaw',
            phone: null,
            addressLine: null,
            city: null,
            postalCode: null,
            loyaltyEnabled: true,
            photos: [],
            languages: [],
            categories: [],
            services: [],
            openingHours: [],
            staff: Array.from({ length: 10 }, (_, i) => ({
              ...staff,
              id: String(i),
              displayName: 'Ola ' + i,
            })),
          },
        }),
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
      const name = 'Studio Premium Platinum Plus';
      await page.route('**/v1/client/loyalty', (r) =>
        r.fulfill({
          json: {
            items: [
              {
                enabled: true,
                bookingSlug: 'studio-nz',
                tier: { basis: 'visits', current: { name, discountPercent: 5 }, next: null },
              },
            ],
          },
        }),
      );
      await page.goto(app.url + '/' + locale + '/b/studio-nz');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const tier = fill(t.bonuses.tier, { name });
      const title = button(tier).getByText(tier, { exact: true });
      await enlargeText(title);
      await expectAuditTextFits(title);
      const labels = [t.salon.servicesTab, t.salon.teamTab, t.salonReviews.title, t.salon.about];
      const bar = page
        .getByRole('tablist')
        .filter({ has: page.getByRole('tab', { name: labels[0], exact: true }) });
      await expect(bar.getByRole('tab')).toHaveText(labels);
      for (const name of labels) {
        const tab = bar.getByRole('tab', { name, exact: true });
        await tab.click();
        await expect(tab).toHaveAttribute('aria-selected', 'true');
        await expect(bar.getByRole('tab', { selected: true })).toHaveCount(1);
        await expect(tab).toBeInViewport({ ratio: 0.99 });
        await target(tab);
        await expectAuditTextFits(tab);
        await expect(tab.getByText(name, { exact: true })).toHaveCSS('white-space', 'nowrap');
      }
      await expect(page.getByRole('button').filter({ hasText: t.salon.call })).toHaveCount(0);
      for (const label of [t.shop.title, t.salon.voucherTitle, t.salon.share, t.salon.directions]) {
        await target(button(label));
        await expectAuditTextFits(button(label));
      }
      const share = button(t.salon.share);
      await page.evaluate(() => {
        let count = 0;
        Object.defineProperty(navigator, 'share', {
          value: async () => {
            document.body.dataset.shares = String(++count);
          },
        });
      });
      await share.dblclick();
      await expect(page.locator('body')).toHaveAttribute('data-shares', '1');
      await expect(page.locator('body')).not.toContainText(/undefined|\{name\}|salon\.\w+/);
    });
  });
}
