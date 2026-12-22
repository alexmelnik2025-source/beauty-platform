import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
test.use({ viewport: { width: 320, height: 800 }, isMobile: true, locale: 'pl-PL' });

test('Happy hours retries the entire screen after a stalled response', async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.clock.install();
  await page.goto(preview());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  let reads = 0;
  await page.route('**' + auditBase + '/happy-hours', (route) => {
    if (++reads === 1) return;
    return route.fulfill({ json: { rules: [] } });
  });
  await openBusinessMenu(page, pl.happyHours.open);
  await expect.poll(() => reads).toBe(1);
  await page.clock.fastForward(31000);
  const banner = page.getByTestId('offline-banner');
  await expect(banner.getByRole('alert')).toHaveText(pl.offline.title);
  await banner.getByRole('button', { name: pl.offline.retry }).click();
  await expect(page.getByText(pl.happyHours.empty)).toBeVisible();
  await expect(banner).toHaveCount(0);
  expect(reads).toBe(2);
});
