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

async function openSettings(page: Page, loseReply = false) {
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
  const network = { offline: false };
  await page.route('**' + auditBase + '/reports/vat-settings', (route) => {
    if (network.offline) return route.abort();
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON();
      writes.push(body);
      Object.assign(settings, body);
      if (loseReply) return route.abort();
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
  return { screen, open, rate, save, settings, writes, network };
}

test('a confirmed rate stops overriding later changes after a lost save reply', async ({
  page,
}) => {
  const { rate, screen, open, save, settings, writes } = await openSettings(page, true);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await rate.fill('7,5');
  await save.click();
  await expect(screen.getByText(/Нет связи с сервером/)).toBeVisible();
  await expectAuditTextFits(screen);
  await expect(rate).toHaveValue('7,5');
  const back = screen.getByRole('button', { name: 'Настройки' });
  await back.click();
  await page.getByRole('button', { name: ru.settings.dontSave, exact: true }).click();
  await open.click();
  // The lost reply was a success: the server already has this rate.
  await expect(rate).toHaveValue('7,5');
  await expect(save).toHaveCount(0);
  await back.click();
  settings.serviceVatPercent = 5;
  await open.click();
  await expect(rate).toHaveValue('5');
  await expect(save).toHaveCount(0);
  expect(writes).toEqual([{ vatPayer: true, serviceVatPercent: 7.5, productVatPercent: 23 }]);
});

test('an invalid rate stays on the screen, and not saving returns to the newest rates', async ({
  page,
}) => {
  const { rate, screen, open, save, settings, writes, network } = await openSettings(page);
  const products = screen.getByLabel('VAT на косметику %');
  const back = screen.getByRole('button', { name: 'Настройки' });
  await rate.fill('7.5');
  await products.fill('101');
  await back.click();
  await stayWithEdits(page, ru.settings.changed.vat);
  await expect(products).toHaveValue('101');
  await save.click();
  await expect(products).toHaveAttribute('aria-invalid', 'true');
  await expect(products).toBeFocused();
  await back.click();
  await page.getByRole('button', { name: ru.settings.dontSave, exact: true }).click();
  settings.serviceVatPercent = 6;
  network.offline = true;
  await open.click();
  const retry = page.getByRole('button', { name: 'Попробовать снова' });
  await expect(retry).toBeVisible();
  network.offline = false;
  await retry.click();
  await expect(rate).toHaveValue('6');
  await expect(products).toHaveValue('23');
  await expect(save).toHaveCount(0);
  expect(writes).toEqual([]);
  await products.fill('0');
  await save.click();
  await expect(screen.getByRole('status')).toBeVisible();
  expect(writes).toEqual([{ vatPayer: true, serviceVatPercent: 6, productVatPercent: 0 }]);
});
