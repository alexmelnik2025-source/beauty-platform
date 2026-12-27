import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { installAuditSession, useAuditPreview } from './audit-business';

const preview = useAuditPreview();
for (const width of [320, 390]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 800 }, locale: 'pl', isMobile: true });
    for (const role of ['owner', 'manager', 'staff'] as const) {
      test(role + ' can use the permitted More menu actions', async ({ page, context }) => {
        await installAuditSession(page, role);
        await context.grantPermissions(['clipboard-write', 'clipboard-read']);
        await page.addInitScript(() =>
          Object.defineProperty(navigator, 'share', { value: undefined }),
        );
        await page.goto(preview());
        await page.getByRole('tab', { name: pl.navigation.more }).click();
        const share = page.getByRole('button', { name: pl.businessMenu.share, exact: true });
        const titles =
          role === 'staff'
            ? [pl.mySpace.work, pl.mySpace.clients]
            : [pl.appTitle, pl.businessMenu.clientsAndSales];
        for (const name of titles)
          await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
        if (role === 'staff') {
          await expect(share).toHaveCount(0);
          // The salon's link is the owner's; a specialist has only their own.
          await expect(
            page.getByRole('button', { name: pl.bookingLink.open, exact: true }),
          ).toHaveCount(0);
          return;
        }
        await share.click();
        await expect(page.getByText(pl.bookingLink.copied)).toBeVisible();
        const link = page.getByText(/\/pl\/b\/studio-dr$/);
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
          await link.innerText(),
        );
        await page.getByRole('button', { name: pl.bookingLink.open }).click();
        await expect(page.getByRole('heading', { name: pl.bookingLink.title })).toBeVisible();
      });
    }
  });
}
