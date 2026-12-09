import { expect, test } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
const active = {
  id: 'cut',
  name: 'Strzyżenie',
  active: true,
  categoryId: null,
  sortOrder: 0,
  priceGrosze: 2500,
  durationMinutes: 30,
  staffIds: ['staff'],
};
const disabled = { ...active, id: 'beard', name: 'Broda', active: false };

for (const width of [320, 390]) {
  test.describe('Usługi at ' + width, () => {
    test.use({ viewport: { width, height: 820 }, isMobile: true, locale: 'pl-PL' });
    for (const mixed of [false, true]) {
      test(
        mixed ? 'filters a disabled service' : 'omits redundant labels and filters',
        async ({ page }) => {
          await installAuditSession(page, 'owner');
          const base = '**' + auditBase;
          await page.route(base + '/services', (r) =>
            r.fulfill({ json: mixed ? [active, disabled] : [active] }),
          );
          await page.route(base + '/service-categories', (r) => r.fulfill({ json: [] }));
          await page.route(base + '/staff-prices', (r) =>
            r.fulfill({ json: { prices: [], durations: [] } }),
          );
          await page.goto(preview());
          await openBusinessMenu(page, 'Usługi');
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          const row = button(active.name);
          await expect(row).toHaveAccessibleDescription(/30 min.*25,00/);
          await expect(row).not.toContainText(/Aktywne|Wyłączona/);
          const label = page.getByText('Wyłączona', { exact: true });
          if (!mixed) {
            await expect(button('Wszystkie')).toHaveCount(0);
            await expect(page.getByText('Aktywne', { exact: true })).toHaveCount(0);
            await expect(label).toHaveCount(0);
            return;
          }
          await expect(button(disabled.name)).toContainText('Wyłączona');
          await expect(label).toHaveCount(1);
          const activeFilter = button('Aktywne');
          const box = await activeFilter.boundingBox();
          expect(box!.width).toBeGreaterThanOrEqual(44);
          expect(box!.height).toBeGreaterThanOrEqual(44);
          await activeFilter.click();
          await expect(button(disabled.name)).toHaveCount(0);
          await expect(row).toBeVisible();
          await button('Wszystkie').click();
          await expect(button(disabled.name)).toHaveAccessibleDescription(
            /30 min.*25,00.*Niedostępna online/,
          );
          await expect(label).toBeVisible();
        },
      );
    }
  });
}
