import { expect, test, type Page } from '@playwright/test';
import { mockBookingSteps } from './booking-steps-fixture';

test.use({ viewport: { width: 320, height: 800 } });

async function largeText(page: Page) {
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
}
async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
}

test('Albanian password sign-in and field errors', async ({ page }) => {
  await page.route('**/v1/auth/login', (r) =>
    r.fulfill({ status: 401, json: { error: { code: 'INVALID_CREDENTIALS' } } }),
  );
  await page.goto('/sq/login');
  await largeText(page);
  const form = page.locator('form');
  await expect.soft(form.locator('label span').last()).toHaveText('Fjalëkalimi');
  await form.locator('button').click();
  await expect.soft(page.locator('#login-email-error')).toHaveText('Plotësoni këtë fushë.');
  await form.locator('[name=email]').fill('ana@example.com');
  await form.locator('[name=password]').fill('invalid');
  await form.locator('button').click();
  await expect
    .soft(page.locator('#login-password-error'))
    .toHaveText('Emaili ose fjalëkalimi është i gabuar.');
  await fits(page);
});

test('Albanian email code sign-in keeps the address and explains retries', async ({ page }) => {
  await page.route('**/v1/auth/code', (r) => r.fulfill({ json: {} }));
  await page.route('**/v1/auth/code/verify', (r) =>
    r.fulfill({ status: 429, json: { error: { code: 'TOO_MANY_ATTEMPTS' } } }),
  );
  await page.goto('/sq/login?via=code');
  await largeText(page);
  await expect(page.locator('form button')).toHaveText('Dërgo kodin');
  await page.locator('[name=email]').fill('ana@example.com');
  await page.locator('form button').click();
  await expect(page.getByRole('status')).toContainText('ana@example.com');
  await expect(page.getByRole('status')).toContainText('10 minuta');
  await page.getByLabel('Kodi nga emaili').fill('123456');
  await page.getByRole('button', { name: 'Hyr', exact: true }).click();
  await expect(page.locator('#login-code-error')).toHaveText(
    'Shumë kode të gabuara. Kërkoni një kod të ri.',
  );
  await fits(page);
});

test('Albanian waitlist explains the maximum of three dates at one salon', async ({ page }) => {
  const { path } = await mockBookingSteps(page);
  await page.route('**/v1/client/waitlist/locations/studio-nz', (r) =>
    r.fulfill({ status: 409, json: { error: { code: 'WAITLIST_LIMIT' } } }),
  );
  await page.goto(path.replace('/pl/', '/sq/'));
  await largeText(page);
  await page.getByRole('button', { name: /Ola/ }).click();
  await page.locator('.day-strip button.full').first().click();
  await page.getByRole('button', { name: 'Më njoftoni kur të lirohet një orar' }).click();
  await page.locator('#waitlist-name').fill('Çelë');
  await page.locator('#waitlist-terms').check();
  await page.getByRole('button', { name: 'Më shtoni në listë' }).click();
  await expect(page.locator('#waitlist-submit-error')).toContainText('maksimumi 3 ditë');
  await fits(page);
});

test('My visits asks for the missing email in Albanian', async ({ page }) => {
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED' } } }),
  );
  await page.goto('/sq/c');
  await largeText(page);
  await page.getByRole('button', { name: 'Dërgo kodin' }).click();
  await expect(page.locator('#visits-email-error')).toHaveText('Plotësoni këtë fushë.');
  await fits(page);
});

test('Salon information opens from an Albanian heading before booking', async ({ page }) => {
  await mockBookingSteps(page);
  await page.route('**/studio-nz/products', (r) => r.fulfill({ json: { products: [] } }));
  await page.goto('/sq/b/studio-nz');
  await largeText(page);
  const heading = page.getByTestId('salon-more').locator('summary');
  await expect(heading).toContainText('Rreth sallonit');
  await heading.click();
  await fits(page);
});
