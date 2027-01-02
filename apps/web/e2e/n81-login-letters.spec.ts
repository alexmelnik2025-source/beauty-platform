import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 320, height: 680 } });

test('registration waits a minute before each verification resend and allows retry after failure', async ({
  page,
}) => {
  const email = 'owner@example.test';
  const requests: unknown[] = [];
  await page.route('**/v1/auth/register', (route) => route.fulfill({ status: 202, json: {} }));
  await page.route('**/v1/auth/resend-verification', (route) => {
    requests.push(route.request().postDataJSON());
    return requests.length === 2 ? route.abort() : route.fulfill({ status: 202, json: {} });
  });
  await page.goto('/pl/register');
  await page.locator('[name=name]').fill('Anna Test');
  await page.locator('[name=email]').fill(email);
  await page.locator('[name=password]').fill('example-for-testing');
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 5000));
  await page.locator('form button').click();
  await expect(page.locator('main')).toContainText(email);
  const resend = page.getByRole('button', { name: /Wyślij ponownie/ });
  await expect(resend).toBeDisabled();
  await page.clock.fastForward(59_000);
  await expect(resend).toBeDisabled();
  expect(requests).toEqual([]);
  await page.clock.fastForward(1000);
  await expect(resend).toBeEnabled();
  await resend.dblclick();
  await expect(resend).toBeDisabled();
  await expect(page.locator('main [role=status]')).toBeVisible();
  expect(requests).toEqual([{ email, locale: 'pl' }]);
  await page.clock.fastForward(59_000);
  await expect(resend).toBeDisabled();
  await page.clock.fastForward(1000);
  await resend.click();
  await expect(page.locator('main [role=alert]')).toBeVisible();
  await page.clock.fastForward(60_000);
  await resend.click();
  await expect(page.locator('main [role=alert]')).toHaveCount(0);
  await expect(page.locator('main [role=status]')).toBeVisible();
  expect(requests).toHaveLength(3);
});
