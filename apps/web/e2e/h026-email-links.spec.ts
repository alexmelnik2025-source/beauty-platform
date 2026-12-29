import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 320, height: 680 } });

test('an accepted invitation confirms the code sign-in only, never a later opening', async ({
  page,
}) => {
  const link = '/en/invite/h026';
  const email = 'staff@example.com';
  let accepted = false;
  await page.route('**/v1/invitations/h026', (route) =>
    accepted
      ? route.fulfill({ status: 410, json: { error: { code: 'INVITATION_ACCEPTED' } } })
      : route.fulfill({
          json: { status: 'pending', organizationName: 'North', role: 'staff', email },
        }),
  );
  await page.route('**/v1/auth/refresh', (route) => route.fulfill({ status: 401 }));
  await page.route('**/v1/auth/code', (route) => route.fulfill({ json: {} }));
  await page.route('**/v1/auth/code/verify', (route) => {
    accepted = true;
    return route.fulfill({ json: { accessToken: 'example' } });
  });

  await page.goto(link);
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  await page.getByRole('button', { name: 'Send the code' }).click();
  await page.getByLabel('Code from the email').fill('123456');
  await page.getByRole('button', { name: 'Join the team' }).click();
  await expect(page.locator('main .note')).toContainText('You are in the team');
  await expect(page.locator('main')).toContainText('North');
  await expect(page.locator('main')).toContainText(email);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await page.reload();
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  await expect(page.locator('main .note')).toContainText('no longer valid');
  await expect(page.locator('main')).not.toContainText(email);
  await expect(page.locator('main')).not.toContainText('North');
  await expect(page.locator('main button')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
