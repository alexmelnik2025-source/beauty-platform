import { expect, test } from '@playwright/test';
import { addStaff, createSalon, json } from './web-salon';

test('links the owner without an invitation and hides the action on other profiles', async ({
  page,
  request,
}) => {
  const salon = await createSalon(request);
  await addStaff(salon, 'Ola', []);
  await addStaff(salon, 'Ewa', []);
  await json(
    await page.request.post('/v1/auth/login', {
      data: { email: salon.email, password: salon.password, clientType: 'web' },
    }),
  );
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/pl/app/team');
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  const profile = page.locator('.list-row').filter({ hasText: 'Ola' });
  const dialog = page.getByRole('dialog');
  const link = dialog.getByRole('button', { name: 'Połącz z moim kontem' });
  await profile.click();
  await expect(link).toBeVisible();
  expect(await link.evaluate((button) => button.scrollWidth <= button.clientWidth)).toBe(true);
  await link.click();
  await expect(dialog.getByText('Ma konto: ' + salon.email)).toBeVisible();
  await expect(link).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Zamknij', exact: true }).click();
  await expect(profile).toContainText(salon.email);
  await page.locator('.list-row').filter({ hasText: 'Ewa' }).click();
  await expect(dialog.getByRole('button', { name: 'Zaproś', exact: true })).toBeVisible();
  await expect(link).toHaveCount(0);
  expect(await salon.get(`${salon.org}/invitations`)).toEqual([]);
});
