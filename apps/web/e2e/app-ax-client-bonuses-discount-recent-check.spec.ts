import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { formatPrice } from '../../mobile-client/src/format';
import { formatDate } from '../../mobile-client/src/bonus';
import { auditLocales, enlargeText } from './app-audit-client-fixture';
import { mockBookingSteps } from './booking-steps-fixture';
import { mockBookingAccount } from './booking-account';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function fits(root: Locator) {
  await expect(root).toBeVisible();
  expect(
    await root.evaluate((el) =>
      [el, ...el.querySelectorAll('*')]
        .filter((node) => {
          const box = node.getBoundingClientRect();
          return (
            box.width &&
            (box.left < -1 ||
              box.right > innerWidth + 1 ||
              (node.matches('[role="button"]') && (box.width < 44 || box.height < 44)) ||
              (node.clientWidth &&
                (node.scrollWidth > node.clientWidth + 1 ||
                  node.scrollHeight > node.clientHeight + 1)))
          );
        })
        .map((node) => node.textContent),
    ),
  ).toEqual([]);
}

for (const locale of auditLocales) {
  const t = DICTIONARIES[locale];
  for (const width of [320, 390]) {
    test.describe(`AX · ${locale} · ${width}px · 130%`, () => {
      test.use({ locale, viewport: { width, height: 740 }, isMobile: true });
      test('recent salons, offline bonuses, empty state and coupon details', async ({ page }) => {
        const name = 'Studio Aleksandra Kowalska-Wiśniewska';
        const expiresAt = '2027-01-12T12:00:00Z';
        const code = 'AX12345678901234567890';
        const card = {
          organization: { id: 'ax', name },
          enabled: true,
          currency: 'EUR',
          balance: 1234.56,
          lifetimeEarned: 1234.56,
          history: [{ id: 'a', type: 'earn', points: 1234.56, createdAt: expiresAt }],
          coupons: [
            {
              id: 'c',
              code,
              name: 'Studio AX',
              status: 'active',
              kind: 'discount_percent',
              discountPercent: 25,
              serviceNames: [],
              expiresAt,
            },
          ],
          bonuses: [
            {
              name: 'Studio AX',
              weekdays: [1],
              staffNames: [],
              multiplier: 2,
              extraPoints: 1234.56,
            },
          ],
        };
        await page.addInitScript(
          (name) =>
            localStorage.setItem('beauty.catalog.recent', JSON.stringify([{ slug: 'ax', name }])),
          name,
        );
        await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [], total: 0 } }));
        await mockBookingAccount(page, locale);
        const loyalty = '**/v1/client/loyalty';
        await page.route(loyalty, (r) => r.abort('connectionreset'));
        await page.goto(app.url);
        const recent = page.getByRole('group', { name: t.catalog.recent, exact: true });
        await enlargeText(recent.getByText(t.catalog.recent, { exact: true }), width);
        await expect(recent.getByRole('button', { name, exact: true })).toBeVisible();
        await fits(recent);
        await recent.getByRole('button', { name: t.catalog.clearLanguages }).click();
        await expect(recent).toHaveCount(0);
        await openClientTab(page, 'profile');
        const panel = page.getByRole('tabpanel');
        const tab = panel.getByRole('tab', { name: t.bonuses.tab, exact: true });
        await tab.click();
        const error = panel.getByRole('alert');
        await expect(error).toHaveText(t.error.network);
        await fits(error);
        await page.route(loyalty, (r) => r.fulfill({ json: { items: [] } }));
        await panel.getByRole('button', { name: t.visits.refresh }).click();
        await fits(panel.getByRole('status').filter({ hasText: t.bonuses.empty }));
        await expect(error).toHaveCount(0);
        await page.route(loyalty, (r) => r.fulfill({ json: { items: [card] } }));
        await page.reload();
        await openClientTab(page, 'profile');
        await tab.click();
        const region = panel.getByRole('region', { name });
        await enlargeText(region.getByRole('heading', { name }), width);
        const hint = panel.getByRole('button', { name: t.bonuses.coupons, exact: true });
        await fits(hint);
        await hint.click();
        await expect(hint).toHaveAttribute('aria-expanded', 'true');
        await fits(panel.getByText(t.bonuses.couponHint, { exact: true }));
        await expect(region.getByText(code)).toBeVisible();
        await expect(
          region.getByText(fill(t.bonuses.validUntil, { date: formatDate(expiresAt, locale) })),
        ).toBeVisible();
        await region.getByRole('button', { name: t.catalog.more, exact: true }).click();
        const money = formatPrice(123456, 'EUR', locale);
        const badge = region.getByText('×2 +' + money, { exact: true });
        await expect(badge).toBeVisible();
        expect(
          await badge.evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return range.getClientRects().length;
          }),
        ).toBe(1);
        await fits(region);
        await region.getByRole('button', { name: t.bonuses.showHistory }).click();
        const history = panel.getByRole('region', { name: t.bonuses.history });
        await expect(history.getByText('+' + money, { exact: true })).toBeVisible();
        await fits(history);
      });
      test('regular and discounted times', async ({ page }) => {
        const { path, slot } = await mockBookingSteps(page);
        await mockBookingAccount(page, locale);
        await page.route('**/v1/public/locations/studio-nz/availability?*', (r) =>
          r.fulfill({
            json: {
              slots: [
                slot,
                {
                  ...slot,
                  start: slot.start.replace('11:00', '12:00'),
                  time: '12:00',
                  discountPercent: 20,
                },
              ],
            },
          }),
        );
        await page.goto(app.url + path.replace('/pl/', '/' + locale + '/'));
        await enlargeText(page.getByRole('heading', { name: t.book.chooseMaster }), width);
        await page.getByRole('button', { name: /^Ola,/ }).click();
        const regular = page.getByRole('button', { name: slot.time, exact: true });
        await expect(regular).toBeVisible();
        await expect(regular).not.toContainText('%');
        const price = formatPrice(8000, 'PLN', locale);
        const discounted = page.getByRole('button', {
          name: `12:00 · ${t.visit.price} ${price} · ${t.visit.discount} −20%`,
          exact: true,
        });
        await fits(discounted);
        await expect(discounted.getByText(price)).toHaveCSS('text-decoration-line', 'line-through');
      });
    });
  }
}
