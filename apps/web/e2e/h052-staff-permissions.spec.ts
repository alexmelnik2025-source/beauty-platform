import { expect, test, type Page } from '@playwright/test';
import { createRoleSalon } from './app-roles-business-fixture';
import { freshAddress } from './addresses';

test.use({ extraHTTPHeaders: freshAddress() });

async function signIn(page: Page, refreshToken: string) {
  await expect(
    await page.request.post('/v1/auth/refresh', {
      headers: { cookie: 'bp_refresh=' + refreshToken },
      data: {},
    }),
  ).toBeOK();
}

test('revoking service access keeps the open draft until the specialist can save again', async ({
  browser,
  page: staff,
  request,
}) => {
  const salon = await createRoleSalon(request);
  const owner = await browser.newPage();
  try {
    await signIn(owner, (await salon.login('owner')).refreshToken);
    await owner.goto('/pl/app/team');

    async function setAccess(action: 'grant' | 'revoke' | 'restore') {
      await owner.getByRole('button', { name: 'Dostęp i uprawnienia' }).click();
      await owner.getByRole('button', { name: /EJ staff/i }).click();
      const sheet = owner.getByRole('dialog');
      const level = sheet.getByLabel('Poziom dostępu');
      if (action === 'grant') await level.selectOption({ label: 'Specjalista Pro' });
      await expect(level).toHaveValue('specialist_pro');
      const enabled = action !== 'revoke';
      const services = sheet.getByRole('checkbox', { name: 'Usługi i ceny' });
      await expect(services).toBeChecked({ checked: !enabled });
      await services.setChecked(enabled);
      await sheet.getByRole('button', { name: 'Zapisz' }).click();
      await expect(sheet).toBeHidden();
    }

    await setAccess('grant');
    await signIn(staff, (await salon.login('staff')).refreshToken);
    await staff.setViewportSize({ width: 320, height: 800 });
    await staff.goto('/pl/app/services');
    await staff.addStyleTag({ content: 'html {font-size: 200% !important;}' });
    await staff.getByRole('button', { name: /EJ Cut/ }).click();
    const draft = staff.getByRole('dialog');
    const name = draft.getByLabel('Nazwa', { exact: true });
    const description = draft.getByLabel(/Opis dla klienta/);
    const save = draft.getByRole('button', { name: 'Zapisz', exact: true });
    await name.fill('H052 Cut');
    await description.fill('Strzyżenie z myciem');

    await setAccess('revoke');
    const rejected = staff.waitForResponse(
      (r) => r.request().method() === 'PATCH' && /\/services\/[^/]+$/.test(r.url()),
    );
    await save.click();
    const response = await rejected;
    expect(response.status()).toBe(403);
    await expect(draft.getByText('Nie masz do tego uprawnień.')).toBeVisible();
    await expect(name).toHaveValue('H052 Cut');
    await expect(description).toHaveValue('Strzyżenie z myciem');

    const servicesUrl = new URL(response.url()).pathname.split('/').slice(0, -1).join('/');
    async function readServices() {
      const result = await request.get(servicesUrl, {
        headers: { Authorization: 'Bearer ' + salon.ownerAccessToken },
      });
      await expect(result).toBeOK();
      return result.json();
    }
    await expect(readServices()).resolves.toEqual([
      expect.objectContaining({ name: 'EJ Cut', description: null }),
    ]);
    await setAccess('restore');
    await save.click();
    await expect(draft).toBeHidden();
    await expect(readServices()).resolves.toEqual([
      expect.objectContaining({ name: 'H052 Cut', description: 'Strzyżenie z myciem' }),
    ]);
  } finally {
    await owner.close();
  }
});
