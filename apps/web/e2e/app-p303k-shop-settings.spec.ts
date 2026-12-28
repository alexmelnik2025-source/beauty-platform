import { test, expect } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { shopPolicyWords } from '../../mobile-business/src/screens/shopPolicyWords';
import {
  auditBase,
  installAuditSession,
  useAuditPreview,
  expectAuditTextFits,
} from './audit-business';

const url = useAuditPreview();
test.use({ locale: 'ru', isMobile: true, viewport: { width: 320, height: 680 } });
test('keeps the maximum stock threshold readable at double text size', async ({ page }) => {
  const t = DICTIONARIES.ru,
    w = shopPolicyWords.ru;
  await installAuditSession(page, 'owner');
  await page.route('**' + auditBase, (route) =>
    route.fulfill({
      json: { version: 1, shopLowStockAt: 100000, shopFulfillment: ['pickup_at_salon'] },
    }),
  );
  await page.goto(url());
  await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
  await page.getByRole('tab', { name: t.navigation.shopSettingsTab, exact: true }).click();
  const row = page.getByRole('button', { name: w.warn });
  await expect(row).toBeVisible();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  for (const control of [
    row,
    page.getByRole('button', { name: w.hold }),
    page.getByRole('switch', { name: w.pause }),
  ]) {
    const box = await control.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  await expectAuditTextFits(row);
  const number = row.getByText('100000', { exact: false });
  expect(
    await number.evaluate((el) => {
      const range = document.createRange();
      range.setStart(el.firstChild!, 0);
      range.setEnd(el.firstChild!, 6);
      return range.getClientRects().length;
    }),
  ).toBe(1);
});
