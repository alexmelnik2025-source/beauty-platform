import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 320, height: 680 } });

for (const flow of ['login', 'reset-password']) {
  test(`${flow}: explain the limit before sending and accept all 128 characters`, async ({
    page,
  }) => {
    const reset = flow === 'reset-password';
    const endpoint = '/v1/auth/' + flow;
    const field = reset ? 'newPassword' : 'password';
    const sent: string[] = [];
    await page.route('**' + endpoint, (route) => {
      const value = route.request().postDataJSON()[field];
      sent.push(value);
      if (value.length > 128) {
        return route.fulfill({
          status: 400,
          json: { error: { code: 'VALIDATION_ERROR', details: [{ path: field }] } },
        });
      }
      return reset
        ? route.fulfill({ json: {} })
        : route.fulfill({ status: 401, json: { error: { code: 'INVALID_CREDENTIALS' } } });
    });
    await page.goto(reset ? '/en/reset-password?token=example-link-for-testing' : '/en/login');
    await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
    if (!reset) await page.locator('[name=email]').fill('owner@example.com');
    const password = page.locator('[name=password]');
    const repeat = page.locator('[name=repeat]');
    const submit = page.locator('form button');
    const valid = 'a'.repeat(127) + 'b';
    await password.fill(valid + 'c');
    if (reset) await repeat.fill(valid + 'c');
    await submit.click();

    await expect(password).toHaveAccessibleDescription(/At most 128 characters/);
    await expect(password).toBeFocused();
    await expect(password).toHaveValue(valid + 'c');
    expect(sent).toEqual([]);

    await password.fill(valid);
    if (reset) await repeat.fill(valid);
    await expect(password).not.toHaveAttribute('aria-invalid', 'true');
    await submit.click();
    if (reset) await expect(page.locator('main [role=status]')).toContainText('Password changed');
    else await expect(password).toHaveAccessibleDescription(/Wrong email or password/);
    expect(sent).toEqual([valid]);
  });
}
