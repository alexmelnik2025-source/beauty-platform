import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { openWalletSalon } from './client-tabs';
import { serveApp } from './mobile-app';

for (const width of [320, 390]) {
  test.describe(`coupon guide at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    test('keeps each balance and expiry visible and shares one guide', async ({ page }) => {
      const app = await serveApp('mobile-client');
      const items = ['A', 'B'].map((id, i) => ({
        organization: { id, name: 'Studio ' + id },
        balance: i + 10,
        enabled: true,
        bonuses: [],
        lifetimeEarned: i + 10,
        coupons: [
          {
            id,
            code: 'CODE-' + id,
            name: 'Rabat',
            status: 'active',
            kind: 'discount_percent',
            discountPercent: 10,
            serviceNames: [],
            expiresAt: `2027-03-1${i}T12:00:00Z`,
          },
        ],
        history: i ? [] : [{ id: 'earn', type: 'earn', points: 10, createdAt: '2026-12-01' }],
      }));
      try {
        await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'pp-client'));
        await page.route('**/v1/client/**', (route) => {
          const path = new URL(route.request().url()).pathname;
          const json = path.endsWith('/loyalty')
            ? { items }
            : path.endsWith('/me')
              ? { email: 'client@example.test', locale: 'pl' }
              : path.endsWith('/summary')
                ? { completed: 0, spent: [] }
                : { items: [] };
          return route.fulfill({ json });
        });
        await page.goto(app.url);
        await page.getByRole('tab', { name: pl.visits.profile, exact: true }).click();
        await page.getByRole('tab', { name: pl.bonuses.tab }).click();
        const guide = page.getByRole('button', { name: pl.bonuses.coupons, exact: true });
        const hint = page.getByText(pl.bonuses.couponHint, { exact: true });
        // Every salon is a card with its own balance; the coupons are on its page.
        for (const item of items)
          await expect(
            page
              .getByRole('region', { name: item.organization.name })
              .getByText(new RegExp('^' + item.balance + '\\s*zł$')),
          ).toBeVisible();
        await expect(guide).toHaveCount(0);
        for (const [i, item] of items.entries()) {
          await openWalletSalon(page, item.organization.name);
          const salon = page.getByRole('region', { name: item.organization.name });
          await expect(guide).toHaveAttribute('aria-expanded', 'false');
          await page.locator('[dir="auto"]').evaluateAll((nodes) => {
            const sizes = nodes.map((node) => parseFloat(getComputedStyle(node).fontSize));
            nodes.forEach((node, at) => {
              (node as HTMLElement).style.fontSize = sizes[at]! * 1.3 + 'px';
            });
          });
          await expect(salon.getByText(new RegExp('^' + item.balance + '\\s*zł$'))).toBeVisible();
          const coupon = salon
            .getByRole('listitem')
            .filter({ hasText: 'CODE-' + item.organization.id });
          await expect(coupon.getByText(`ważny do 1${i} mar 2027`)).toBeVisible();
          expect(await salon.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
          await expect(hint).toHaveCount(0);
          await guide.click();
          await expect(guide).toHaveAttribute('aria-expanded', 'true');
          await expect(hint).toHaveCount(1);
          await expect(hint).toBeVisible();
          await guide.click();
          await expect(hint).toHaveCount(0);
          const showHistory = salon.getByRole('button', { name: pl.bonuses.showHistory });
          if (item.history.length) {
            await showHistory.click();
            await expect(
              page
                .getByRole('region', { name: pl.bonuses.history, exact: true })
                .getByRole('listitem'),
            ).toHaveCount(1);
            await page.getByRole('button', { name: item.organization.name, exact: true }).click();
          } else await expect(showHistory).toHaveCount(0);
          await page.getByRole('button', { name: pl.bonuses.tab, exact: true }).click();
        }
      } finally {
        app.server.close();
      }
    });
  });
}
