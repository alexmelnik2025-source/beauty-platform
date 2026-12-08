import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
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
        await expect(guide).toHaveAttribute('aria-expanded', 'false');
        await page.locator('[dir="auto"]').evaluateAll((nodes) => {
          const sizes = nodes.map((node) => parseFloat(getComputedStyle(node).fontSize));
          nodes.forEach((node, i) => {
            (node as HTMLElement).style.fontSize = sizes[i]! * 1.3 + 'px';
          });
        });
        const hint = page.getByText(pl.bonuses.couponHint, { exact: true });
        await expect(hint).toHaveCount(0);
        for (const [i, item] of items.entries()) {
          const salon = page.getByRole('region', { name: item.organization.name });
          await expect(salon.getByText(new RegExp('^' + item.balance + '\\s*zł$'))).toBeVisible();
          const coupon = salon
            .getByRole('listitem')
            .filter({ hasText: 'CODE-' + item.organization.id });
          await expect(coupon.getByText(`ważny do 1${i} mar 2027`)).toBeVisible();
          expect(await salon.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        }
        await guide.click();
        await expect(guide).toHaveAttribute('aria-expanded', 'true');
        await expect(hint).toHaveCount(1);
        await expect(hint).toBeVisible();
        await guide.click();
        await expect(hint).toHaveCount(0);
        const first = page.getByRole('region', { name: 'Studio A' });
        const history = first.getByRole('list', { name: pl.bonuses.history });
        await expect(history).toHaveCount(0);
        await expect(
          page
            .getByRole('region', { name: 'Studio B' })
            .getByRole('button', { name: pl.bonuses.showHistory }),
        ).toHaveCount(0);
        await first.getByRole('button', { name: pl.bonuses.showHistory }).click();
        await expect(history.getByRole('listitem')).toBeVisible();
        await first.getByRole('button', { name: pl.bonuses.hideHistory }).click();
        await expect(history).toHaveCount(0);
      } finally {
        app.server.close();
      }
    });
  });
}
