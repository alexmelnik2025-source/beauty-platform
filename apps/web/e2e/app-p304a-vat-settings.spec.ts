import { expect, test } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
test.use({ viewport: { width: 320, height: 844 }, isMobile: true });

test('VAT commission radios identify their category when focused individually', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  await page.addInitScript(() => localStorage.setItem('beauty.business.locale', 'ru'));
  await page.route('**' + auditBase + '/reports/vat-settings', (route) =>
    route.fulfill({
      json: {
        configured: true,
        vatPayer: true,
        serviceVatPercent: 8,
        productVatPercent: 23,
        serviceCommissionBase: 'gross',
        productCommissionBase: 'net',
        firstDay: false,
      },
    }),
  );
  await page.goto(preview());
  await page.getByRole('tab', { name: 'Ещё' }).click();
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.getByRole('button', { name: 'VAT и проценты' }).click();
  const screen = page.getByTestId('vat-settings');
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  const radios = screen.getByRole('radio');
  await expect(radios).toHaveCount(6);
  const names = await radios.evaluateAll((items) =>
    items.map((item) => item.getAttribute('aria-label')),
  );
  expect(new Set(names).size).toBe(6);
  const services = screen.getByRole('radio', { name: /Услуги.*без VAT/ });
  const products = screen.getByRole('radio', { name: /Косметика.*без VAT/ });
  await expect(services).not.toBeChecked();
  await expect(products).toBeChecked();
  await services.click();
  await expect(services).toBeChecked();
  await expect(products).toBeChecked();
  await expectAuditTextFits(screen);
});
