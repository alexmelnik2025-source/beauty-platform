import { test, expect } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { holdLabel, shopPolicyWords } from '../../mobile-business/src/screens/shopPolicyWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
for (const [locale, width] of [
  ['ru', 390],
  ['pl', 320],
  ['en', 390],
  ['uk', 320],
] as const) {
  test.describe('V13 ' + locale, () => {
    test.use({ locale, isMobile: true, viewport: { width, height: 800 } });
    test('saves one setting at a time and shows a custom hold period', async ({ page }) => {
      const t = DICTIONARIES[locale],
        w = shopPolicyWords[locale];
      await installAuditSession(page, 'owner');
      let location = {
        version: 1,
        shopReservationDays: 21,
        shopLowStockAt: null,
        shopPaused: false,
        shopFulfillment: ['pickup_at_salon'],
      };
      const writes: unknown[] = [];
      await page.route('**' + auditBase, (route) => {
        if (route.request().method() === 'PATCH') {
          const body = route.request().postDataJSON();
          writes.push(body);
          location = { ...location, ...body, version: location.version + 1 };
        }
        return route.fulfill({ json: location });
      });
      await page.goto(url());
      await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
      await page.getByRole('tab', { name: t.navigation.shopSettingsTab, exact: true }).click();
      if (width === 320)
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      const button = (name: string) => page.getByRole('button', { name });
      await expect(button(w.hold)).toContainText(holdLabel(locale, 21));
      await expectAuditTextFits(button(w.hold));
      await button(w.hold).click();
      const radio = (n: number) =>
        page.getByRole('radio', { name: holdLabel(locale, n), exact: true });
      await expect(radio(21)).toBeChecked();
      for (const n of [3, 7, 14, 30]) await expect(radio(n)).toBeVisible();
      await radio(3).click();
      await button(w.done).click();
      await expect(button(w.hold)).toContainText(holdLabel(locale, 3));
      await button(w.warn).click();
      const input = page.getByRole('textbox', { name: w.low });
      await input.fill('100001');
      await expect(button(w.done)).toBeDisabled();
      await input.fill('3');
      await button(w.done).click();
      await expect(button(w.warn)).toContainText('3 ' + w.unit);
      const pause = page.getByRole('switch', { name: w.pause });
      await pause.click();
      await expect(page.getByText(w.info)).toBeVisible();
      await expect(pause).toBeChecked();
      await pause.click();
      await expect(page.getByText(w.info)).toHaveCount(0);
      expect(writes).toEqual([
        { version: 1, shopReservationDays: 3 },
        { version: 2, shopLowStockAt: 3 },
        { version: 3, shopPaused: true },
        { version: 4, shopPaused: false },
      ]);
    });
  });
}
