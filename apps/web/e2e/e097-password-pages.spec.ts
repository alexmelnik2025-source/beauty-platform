import { expect, test, type Page } from '@playwright/test';

const token = 'example-link-for-browser-tests';
const email = 'invited@example.com';
const reset = '/en/reset-password?token=' + token;
const invite = '/en/invite/' + token;
const preview = { email, organizationName: 'Example', role: 'staff', status: 'pending' };
const invalid = { status: 400, json: { error: { code: 'INVALID_TOKEN' } } };

test.use({ viewport: { width: 320, height: 680 } });
test('the receipt names the address actually submitted', async ({ page }) => {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/auth/forgot-password', async (route) => {
    await waiting;
    await route.fulfill({ json: { message: 'ok' } });
  });
  await page.goto('/en/forgot-password?email=' + email);
  await expect(page.locator('input')).toHaveValue(email);
  await page.locator('form button').click();
  await page.locator('input').fill('other@example.com');
  release();
  await expect(page.locator('main [role=status]')).toContainText(
    'If there is an account with ' + email,
  );
});

async function enterPassword(page: Page, link = reset) {
  await page.goto(link);
  await page.locator('[name=password]').fill('example-for-testing');
  await page.locator('[name=repeat]').fill('example-for-testing');
}

test('saving locks both fields and a lost response leaves a recovery link', async ({ page }) => {
  let saves = 0;
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/auth/reset-password', async (route) => {
    saves++;
    await waiting;
    await route.abort();
  });
  await enterPassword(page);
  await page.locator('form button').dblclick();
  try {
    await expect.soft(page.locator('[name=password]')).not.toBeEditable({ timeout: 1500 });
    await expect.soft(page.locator('[name=repeat]')).not.toBeEditable({ timeout: 1500 });
  } finally {
    release();
  }
  await expect(page.locator('#reset-save-error')).toBeVisible();
  expect(saves).toBe(1);
  await expect.soft(page.locator('[name=password]')).toHaveValue('example-for-testing');
  await expect(page.locator('main a[href="/en/forgot-password"]')).toBeVisible();
});

test('used in another tab, expired and truncated reset links allow a new request', async ({
  page,
  context,
}) => {
  let used = false;
  await context.route('**/v1/auth/reset-password', async (route) => {
    const expired = route.request().postDataJSON().token === token + '-yesterday';
    const response = expired || used ? invalid : { json: { message: 'ok' } };
    used = true;
    await route.fulfill(response);
  });
  const other = await context.newPage();
  await Promise.all([enterPassword(page), enterPassword(other)]);
  await page.locator('form button').click();
  await expect(page.locator('main a[href="/en/login"]')).toBeVisible();
  await other.locator('form button').click();
  await expect(other.locator('main a[href="/en/forgot-password"]')).toBeVisible();
  await enterPassword(page);
  await page.locator('form button').click();
  await expect(page.locator('main a[href="/en/forgot-password"]')).toBeVisible();
  used = false;
  await enterPassword(page, reset + '-yesterday');
  await page.locator('form button').click();
  await expect(page.locator('main a[href="/en/forgot-password"]')).toBeVisible();
  await page.goto('/en/reset-password?token=short');
  await expect(page.locator('main a[href="/en/forgot-password"]')).toBeVisible();
});

test('mail preview does not consume verification and a network failure allows retry', async ({
  page,
}) => {
  let calls = 0;
  await page.route('**/v1/auth/verify-email', async (route) => {
    calls++;
    if (calls === 1) await route.abort();
    else await route.fulfill({ json: { message: 'ok' } });
  });
  await page.goto('/en/verify-email?token=' + token);
  await expect(page.locator('main button')).toHaveText('Confirm email address');
  expect(calls).toBe(0);
  await page.locator('main button').click();
  await expect(page.locator('main [role=alert]')).toBeVisible();
  await page.locator('main button').click();
  await expect(page.locator('main h1')).toContainText('Address confirmed');
  expect(calls).toBe(2);
});

for (const status of ['revoked', 'accepted']) {
  test('invitation ' + status + ' while entering code', async ({ page }) => {
    let signedIn = false;
    await page.route('**/v1/invitations/' + token, (route) =>
      route.fulfill({ json: { ...preview, status: signedIn ? status : 'pending' } }),
    );
    await page.route('**/v1/auth/refresh', (route) => route.fulfill({ status: 401 }));
    await page.route('**/v1/auth/code', (route) => route.fulfill({ json: {} }));
    await page.route('**/v1/auth/code/verify', (route) => {
      signedIn = true;
      return route.fulfill({ json: { accessToken: 'example' } });
    });
    await page.goto(invite);
    await page.locator('main button').click();
    await page.locator('[name=code]').fill('123456');
    await page.locator('form button').first().click();
    await expect(page.locator('main .note')).toContainText(
      status === 'accepted' ? 'in the team' : 'no longer valid',
    );
  });
}

test('another signed-in address cannot join', async ({ page }) => {
  await page.route('**/v1/invitations/' + token, (route) => route.fulfill({ json: preview }));
  await page.route('**/v1/auth/refresh', (route) =>
    route.fulfill({ json: { accessToken: 'example' } }),
  );
  await page.route('**/v1/me', (route) =>
    route.fulfill({ json: { user: { email: 'other@example.com' } } }),
  );
  await page.goto(invite);
  await expect(page.locator('main .note')).toContainText('another address');
  await expect(page.locator('main button')).toHaveCount(0);
});
