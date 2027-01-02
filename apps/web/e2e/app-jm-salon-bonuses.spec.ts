import { bonusesTab, openClientTab, openWalletSalon } from './client-tabs';
import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

test('retries on the same tab and keeps PLN history and legacy coupons with their salon', async ({
  page,
}) => {
  const app = await serveApp('mobile-client');
  const studio = {
    organization: { id: 'b', name: 'Studio B' },
    enabled: false,
    balance: 0.05,
    lifetimeEarned: 0.05,
    coupons: [],
    history: [],
    bonuses: [],
    tier: null,
  };
  const gestalt = {
    ...studio,
    organization: { id: 'a', name: 'GESTALT' },
    enabled: true,
    balance: 45.25,
    lifetimeEarned: 50.25,
    coupons: [
      {
        id: 'coupon',
        code: 'OLD-25',
        name: 'Rabat',
        status: 'active',
        kind: 'discount_percent',
        discountPercent: 25,
        serviceNames: [],
        expiresAt: '2027-03-10T12:00:00Z',
      },
    ],
    history: [
      {
        id: 'earn',
        type: 'earn',
        points: 2.25,
        serviceName: 'Broda',
        createdAt: '2026-12-01T12:00:00Z',
        expiresAt: '2027-01-15T12:00:00Z',
      },
      { id: 'spend', type: 'redeem', points: -5, createdAt: '2026-12-02T12:00:00Z' },
    ],
  };
  try {
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'jm-client'));
    await page.route('**/v1/client/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      const json = path.endsWith('/me')
        ? { email: 'client@example.test', locale: 'pl' }
        : path.endsWith('/summary')
          ? { completed: 0, spent: [] }
          : { items: [] };
      return route.fulfill({ json });
    });
    let requests = 0;
    await page.route('**/v1/client/loyalty', (route) =>
      ++requests === 1
        ? route.abort('internetdisconnected')
        : route.fulfill({ json: { items: [gestalt, studio] } }),
    );
    await page.goto(app.url);
    await openClientTab(page, 'visits');
    await expect(page.getByText(pl.visits.emptyUpcoming, { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: pl.visits.profile, exact: true }).click();
    const tab = page.getByRole('tab', { name: pl.bonuses.tab });
    await tab.click();
    await expect(page.getByRole('alert')).toHaveText(pl.error.network);
    await expect(bonusesTab(page, 'pl')).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('button', { name: pl.visits.refresh, exact: true }).click();
    const first = page.getByRole('region', { name: 'GESTALT' });
    const second = page.getByRole('region', { name: 'Studio B' });
    await expect(first.getByText(/^45,25\s*zł$/)).toBeVisible();
    await expect(second.getByText(/^0,05\s*zł$/)).toBeVisible();
    await expect(page.getByText(pl.bonuses.appOnly)).toHaveCount(1);
    await expect(second.getByRole('list')).toHaveCount(0);
    await openWalletSalon(page, 'GESTALT');
    await expect(second).toHaveCount(0);
    const coupons = first.getByRole('list', { name: pl.bonuses.coupons });
    await expect(coupons).toContainText('OLD-25');
    await expect(coupons).toContainText('ważny do 10 mar 2027');
    await expect(first).not.toContainText(/pieczątk|punkt/i);
    await first.getByRole('button', { name: pl.bonuses.showHistory }).click();
    const history = page.getByRole('region', { name: pl.bonuses.history });
    await expect(history.getByRole('listitem').first()).toContainText(
      /Broda.*ważny do 15 sty 2027.*\+2,25\s*zł/,
    );
    await expect(history.getByRole('listitem').last()).toContainText(/Płatność bonusami.*-5\s*zł/);
    await expect(history).not.toContainText(/pieczątk|punkt/i);
    await history.locator('[dir="auto"]').evaluateAll((nodes) => {
      const sizes = nodes.map((node) => parseFloat(getComputedStyle(node).fontSize));
      nodes.forEach((node, i) => {
        (node as HTMLElement).style.fontSize = sizes[i]! * 1.3 + 'px';
      });
    });
    expect(await history.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    // Back to the salon, and from there to all of them.
    await page.getByRole('button', { name: 'GESTALT', exact: true }).click();
    await expect(history).toHaveCount(0);
    await expect(first).toBeVisible();
    await page.getByRole('button', { name: pl.bonuses.tab, exact: true }).click();
    await expect(second).toBeVisible();
    expect(requests).toBe(2);
  } finally {
    app.server.close();
  }
});
