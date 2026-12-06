import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

test('a new salon saves a categorized template and changes its category in the cabinet', async ({
  page,
  request,
}) => {
  const email = 'nj-' + randomUUID() + '@example.com';
  const password = 'e2e-password-123';
  await expect(
    await request.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password, name: 'NJ Owner' },
    }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await expect(
    await request.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token) } }),
  ).toBeOK();
  await page.setExtraHTTPHeaders(freshAddress());
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Hasło').fill(password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.getByLabel('Nazwa firmy').fill('NJ ' + randomUUID());
  await page.getByLabel('Ulica i numer').fill('Polna 1');
  await page.getByLabel('Miasto').fill('Warszawa');
  await page.getByLabel('Kod pocztowy').fill('00-001');
  await page.getByLabel('Szablon usługi').selectOption('beard');
  await page.getByRole('button', { name: 'Utwórz salon' }).click();
  const dialog = page.getByRole('dialog');
  const category = dialog.getByLabel('Kategoria', { exact: true });
  await expect(dialog.getByLabel('Nazwa', { exact: true })).toHaveValue('Trymowanie brody');
  await expect(dialog.getByLabel('Nazwa kategorii')).toHaveValue('Broda');
  await dialog.getByLabel(/^Cena \(/).fill('70');
  const save = dialog.getByRole('button', { name: 'Zapisz', exact: true });
  await save.click();
  const service = page.getByRole('button', { name: /Trymowanie brody/ });
  await service.click();
  await expect(category.locator('option:checked')).toHaveText('Broda');
  await category.selectOption({ label: 'Nowa kategoria' });
  await dialog.getByLabel('Nazwa kategorii').fill('Stylizacja');
  await save.click();
  await service.click();
  await expect(category.locator('option:checked')).toHaveText('Stylizacja');
  await category.selectOption({ label: 'Broda' });
  await save.click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await service.click();
  await expect(category.locator('option:checked')).toHaveText('Broda');
});
