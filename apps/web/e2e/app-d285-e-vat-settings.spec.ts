import { expect, test, type Page } from '@playwright/test';
import { ru } from '../../mobile-business/src/locales/ru';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { stayWithEdits } from './mobile-app';

const preview = useAuditPreview();
test.use({ viewport: { width: 320, height: 844 }, isMobile: true });

async function openSettings(page: Page) {
  await installAuditSession(page, 'owner');
  await page.addInitScript(() => localStorage.setItem('beauty.business.locale', 'ru'));
  const settings = {
    configured: true,
    vatPayer: true,
    serviceVatPercent: 8,
    productVatPercent: 23,
    serviceCommissionBase: 'gross',
    productCommissionBase: 'gross',
    firstDay: false,
  };
  const writes: unknown[] = [];
  await page.route('**' + auditBase + '/reports/vat-settings', (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON();
      writes.push(body);
      Object.assign(settings, body);
    }
    return route.fulfill({ json: settings });
  });
  await page.goto(preview());
  await page.getByRole('tab', { name: 'Ещё' }).click();
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  const open = page.getByRole('button', { name: 'VAT и проценты' });
  await open.click();
  const screen = page.getByTestId('vat-settings');
  const rate = screen.getByLabel('VAT на услуги %');
  await expect(rate).toHaveValue('8');
  const save = screen.getByRole('button', { name: 'Сохранить', exact: true });
  return { screen, open, rate, save, settings, writes };
}

test('validate the full pasted VAT rate before saving', async ({ page }) => {
  const { rate, save, writes, screen } = await openSettings(page);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await rate.selectText();
  await page.keyboard.insertText('100,01');
  await save.click();
  await expect(rate).toHaveAttribute('aria-invalid', 'true');
  await expect(rate).toHaveValue('100,01');
  await expectAuditTextFits(screen);
  expect(writes).toEqual([]);
  await rate.fill('7,5');
  await save.click();
  await expect(screen.getByRole('status')).toBeVisible();
  expect(writes).toEqual([{ vatPayer: true, serviceVatPercent: 7.5, productVatPercent: 23 }]);
});

test('a reverted rate does not override a newer rate on reopening', async ({ page }) => {
  const { rate, save, screen, open, settings } = await openSettings(page);
  await rate.fill('9');
  await expect(save).toBeVisible();
  await rate.fill('8');
  await expect(save).toHaveCount(0);
  await screen.getByRole('button', { name: 'Настройки' }).click();
  settings.serviceVatPercent = 5;
  await open.click();
  await expect(rate).toHaveValue('5');
  await expect(save).toHaveCount(0);
});

test('leaving asks about a changed product rate, an equivalent service rate is not a change', async ({
  page,
}) => {
  const { rate, screen, save, writes } = await openSettings(page);
  await rate.fill('8,0');
  await expect(save).toHaveCount(0);
  const products = screen.getByLabel('VAT на косметику %');
  await products.fill('12');
  await screen.getByRole('button', { name: 'Настройки' }).click();
  await stayWithEdits(page, ru.settings.changed.vat);
  await expect(products).toHaveValue('12');
  await save.click();
  await expect(screen.getByRole('status')).toBeVisible();
  expect(writes).toEqual([{ vatPayer: true, serviceVatPercent: 8, productVatPercent: 12 }]);
});
