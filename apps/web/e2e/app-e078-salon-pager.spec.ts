import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { installAuditSession, useAuditPreview } from './audit-business';

const url = useAuditPreview();
for (const locale of ['uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });
    test('large tab labels fit and rapid taps keep the last page selected after rotation', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      await page.goto(url());
      const t = DICTIONARIES[locale];
      const tab = (name: string) => page.getByRole('tab', { name, exact: true });
      await expect(tab(t.navigation.calendar)).toBeVisible();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      for (const width of [320, 1024]) {
        await page.setViewportSize({ width, height: 844 });
        for (const name of [
          t.navigation.calendar,
          t.clients.open,
          t.shop.open,
          t.navigation.more,
        ]) {
          const label = tab(name).getByText(name, { exact: true });
          await expect(label).toHaveCSS('font-size', '22px');
          expect(
            await label.evaluate(
              (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
            ),
            name,
          ).toBe(true);
        }
        await tab(t.shop.open).evaluate((el) => (el as HTMLElement).click());
        await tab(t.clients.open).evaluate((el) => (el as HTMLElement).click());
        await expect(tab(t.clients.open)).toHaveAttribute('aria-selected', 'true');
        await expect(
          page.getByRole('tabpanel', { name: t.clients.open, exact: true }),
        ).toBeInViewport({ ratio: 0.99 });
      }
    });
  });
}
