import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { walletWords } from '../../mobile-client/src/screens/walletWords';
import { mockBookingAccount } from './booking-account';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 844 }, isMobile: true });

test.beforeEach(async ({ page }) => {
  await page.route('**/v1/**', (route) => route.fulfill({ json: { items: [] } }));
  await mockBookingAccount(page, 'pl');
  await page.goto(app.url);
  await openClientTab(page, 'profile');
  await page.getByRole('tab', { name: pl.bonuses.tab, exact: true }).click();
});

test('wallet tab orientation follows text enlargement', async ({ page }) => {
  const tabs = page.getByRole('tablist', { name: pl.bonuses.tab });
  await expect(tabs).toHaveCSS('flex-direction', 'row');
  const zoom = await page.addStyleTag({
    content: '* { -webkit-text-size-adjust: 200% !important }',
  });
  await expect(tabs).toHaveCSS('flex-direction', 'column');
  await expect(tabs).toHaveAttribute('aria-orientation', 'vertical');
  await zoom.evaluate((el) => {
    el.parentNode?.removeChild(el);
  });
  await expect(tabs).toHaveCSS('flex-direction', 'row');
  await expect(tabs).not.toHaveAttribute('aria-orientation', 'vertical');
});

test('a partially spent voucher is neither empty nor full for screen readers', async ({ page }) => {
  const items = [10, 9990].map((balanceGrosze, index) => ({
    id: String(index),
    salonName: 'Studio',
    code: 'ABCD234' + index,
    amountGrosze: 10000,
    balanceGrosze,
    currency: 'PLN',
    validUntil: null,
    status: 'active',
    soldDate: '2026-12-01',
    uses: [],
  }));
  await page.route('**/v1/client/gift-vouchers', (route) => route.fulfill({ json: { items } }));
  await page.getByRole('tab', { name: walletWords.pl.vouchers, exact: true }).click();
  const bars = page.getByRole('progressbar');
  await expect(bars).toHaveCount(2);
  await expect.soft(bars.first()).toHaveAttribute('aria-valuenow', '0.1');
  await expect.soft(bars.last()).toHaveAttribute('aria-valuenow', '99.9');
});
