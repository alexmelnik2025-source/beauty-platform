import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { expectAuditTextFits, installAuditSession, useAuditPreview } from './audit-business';

const preview = useAuditPreview();
for (const width of [320, 390]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 800 }, locale: 'pl', isMobile: true });
    for (const role of ['owner', 'staff'] as const) {
      test(role + ' opens notifications from the salon header', async ({ page }) => {
        await installAuditSession(page, role);
        await page.route('**/v1/me/notifications/unread-count*', (route) =>
          route.fulfill({ json: { unread: 2 } }),
        );
        await page.route('**/v1/me/notifications?*', (route) => route.fulfill({ json: [] }));
        const shared: string[] = [];
        await page.exposeFunction('shareFromMenu', ({ url }: { url: string }) => shared.push(url));
        await page.addInitScript(() =>
          Object.defineProperty(navigator, 'share', {
            value: Reflect.get(window, 'shareFromMenu'),
          }),
        );
        await page.goto(preview());
        await page.getByRole('tab', { name: pl.navigation.more }).click();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        await expectAuditTextFits(
          page.getByRole('heading', { name: role === 'staff' ? 'Anna' : 'Studio DR', exact: true }),
        );
        // A specialist sees their own name first and the salon next to their role.
        await expectAuditTextFits(
          page.getByText(pl.salons.role[role] + (role === 'staff' ? ' · Studio DR' : ''), {
            exact: true,
          }),
        );
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        for (const label of [pl.navigation.calendar, pl.clients.open, pl.navigation.products]) {
          await expect(button(label)).toHaveCount(0);
        }
        // The owner has the shop as a tab, a specialist looks at it and sells from the menu.
        await expect(button(pl.shop.open)).toHaveCount(role === 'staff' ? 1 : 0);
        const share = button(pl.businessMenu.share);
        if (role === 'owner') {
          const url = page.getByText(/\/pl\/b\/studio-dr$/);
          await expectAuditTextFits(url);
          await share.click();
          await expect.poll(() => shared).toEqual([await url.innerText()]);
        } else {
          await expect(share).toHaveCount(0);
        }
        await button(pl.notifications.open + ' (2)').click();
        await expect(page.getByRole('heading', { name: pl.notifications.title })).toBeVisible();
        await expect(page.getByText(pl.notifications.empty)).toBeVisible();
      });
    }
  });
}
