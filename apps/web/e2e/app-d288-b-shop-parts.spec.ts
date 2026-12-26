import { expect, test } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { formWords } from '../../mobile-business/src/screens/productFormWords';
import { pl } from '../../mobile-business/src/locales/pl';

const url = useAuditPreview();

test('Space toggles purchase VAT once and keeps the entered price', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await installAuditSession(page, 'owner');
  await page.route('**' + auditBase + '/products', (route) =>
    route.fulfill({
      json: { products: [], sold30Days: [], reserved: [], productVatPercent: 23 },
    }),
  );
  await page.route('**' + auditBase + '/shop/catalog/form', (route) =>
    route.fulfill({
      json: { drafts: [], marketVerified: false, shipping: false },
    }),
  );
  const w = formWords.pl;
  await page.goto(url());
  await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
  await page.getByRole('button', { name: pl.products.add, exact: true }).click();
  await page.getByRole('textbox', { name: w.name, exact: true }).fill('Clay');
  await page.getByRole('button', { name: w.next, exact: true }).click();
  await page.getByRole('textbox', { name: w.costNet, exact: true }).fill('73,80');
  const toggle = page.getByRole('switch', { name: w.costHasVat });
  await expect(toggle).not.toBeChecked();
  await toggle.focus();
  await page.keyboard.down('Space');
  await page.keyboard.down('Space'); // Auto-repeat while the key is held.
  await page.keyboard.up('Space');
  await expect(toggle).toBeChecked();
  await expect(page.getByTestId('purchase-net')).toContainText('60,00');
  await toggle.press('Space');
  await expect(toggle).not.toBeChecked();
  await expect(page.getByRole('textbox', { name: w.costNet, exact: true })).toHaveValue('73,80');
});
