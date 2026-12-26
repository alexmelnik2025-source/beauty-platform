import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { mockBookingAccount } from './booking-account';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true });

test('an active coupon expires while the client keeps bonuses open', async ({ page }) => {
  const app = await serveApp('mobile-client');
  try {
    const t = DICTIONARIES.pl.bonuses;
    await page.clock.install({ time: new Date('2027-01-12T11:58:00Z') });
    const coupon = {
      name: 'Rabat',
      kind: 'discount_percent',
      discountPercent: 25,
      serviceNames: [],
      expiresAt: '2027-01-12T12:00:00Z',
    };
    const card = {
      organization: { id: 'm', name: 'Studio M' },
      enabled: true,
      currency: 'PLN',
      balance: 12.34,
      history: [],
      bonuses: [],
      coupons: [
        { ...coupon, id: '1', code: 'JAN', status: 'active' },
        { ...coupon, id: '2', code: 'FEB', status: 'used' },
        { ...coupon, id: '3', code: 'MAR', status: 'active', expiresAt: null },
      ],
    };
    await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [] } }));
    await mockBookingAccount(page);
    await page.route('**/v1/client/loyalty', (r) => r.fulfill({ json: { items: [card] } }));
    await page.goto(app.url);
    await openClientTab(page, 'profile');
    await page.getByRole('tab', { name: t.tab, exact: true }).click();
    const rows = page.getByRole('list', { name: t.coupons }).getByRole('listitem');
    await expect(rows.first()).toContainText(t.coupon.active);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await page.clock.fastForward(121_000);
    await expect(rows.first()).toContainText(t.coupon.expired);
    await expect(rows.nth(1)).toContainText(t.coupon.used);
    await expect(rows.nth(2)).toContainText(t.coupon.active);
    expect(
      await rows.evaluateAll((items) =>
        items.filter((row) => row.scrollWidth > row.clientWidth + 1).map((row) => row.textContent),
      ),
    ).toEqual([]);
  } finally {
    app.server.close();
  }
});
