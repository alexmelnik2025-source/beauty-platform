import { expect, test, type Page } from '@playwright/test';
import { mockBookingSteps } from './booking-steps-fixture';

test.use({ viewport: { width: 320, height: 800 } });

async function enlarge(page: Page) {
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
}

test('Turkish salon details and booking date', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const { path, slot, service, staff } = await mockBookingSteps(page);
  await page.route('**/studio-nz/products', (route) => route.fulfill({ json: { products: [] } }));
  await page.route(/\/v1\/client\/me(\/contact)?$/, (route) =>
    route.fulfill({ status: 401, json: {} }),
  );
  await page.route('**/v1/public/holds/nz/code', (route) =>
    route.fulfill({ json: { channel: 'email' } }),
  );
  await page.route('**/v1/public/holds/nz/confirm', (route) =>
    route.fulfill({
      json: {
        appointment: { ...slot, service, staff },
        manageToken: 'test',
      },
    }),
  );
  await page.goto(path.split('?')[0]!.replace('/pl/', '/tr/'));
  await enlarge(page);
  await expect(page.getByTestId('salon-more').locator('summary')).toContainText('Salon hakkında');
  await page.getByText(service.name, { exact: true }).click();
  await page.getByRole('button', { name: /Ola/ }).click();
  await page.getByRole('button', { name: '11:00', exact: true }).click();
  await expect(page.locator('#booking-name')).toBeVisible();
  await page.locator('#booking-name').fill('Işıl Yiğit');
  await page.locator('input[type=tel]').fill('600123456');
  await page.locator('input[type=email]').fill('test@example.com');
  await page.locator('#booking-terms').check();
  await page.getByRole('button', { name: 'Kod gönder' }).click();
  await page.locator('#booking-code').fill('123456');
  await page.route('**/appointments/test/products', (route) =>
    route.fulfill({
      json: {
        currency: 'PLN',
        canChange: true,
        reservations: [],
        available: [
          { id: 'wax', name: 'Saç mumu', priceGrosze: 2500, available: true, photoId: null },
        ],
      },
    }),
  );
  await page.getByRole('button', { name: 'Randevuyu onayla' }).click();
  await expect(page.getByTestId('booked-products')).toContainText(
    'Ziyaretinize bir şey eklemek ister misiniz?',
  );
  expect(errors).toEqual([]);
  await expect(page.getByText('Görüşmek üzere!')).toBeVisible();
  await expect(page.locator('main')).toContainText('11:00 · 12 Oca');
});

test('Turkish client sign-in explains an empty email', async ({ page }) => {
  await page.route('**/v1/client/me', (route) => route.fulfill({ status: 401, json: {} }));
  await page.goto('/tr/c');
  await enlarge(page);
  await page.getByRole('button', { name: 'Kod gönder' }).click();
  await expect(page.locator('form')).toContainText('Bu alanı doldurun.');
});

test('Turkish login offers password and email code', async ({ page }) => {
  await page.route('**/v1/auth/code', (route) => route.fulfill({ json: {} }));
  await page.goto('/tr/login');
  await enlarge(page);
  await expect(page.locator('form')).toContainText('Şifre');
  await page.getByText('E-posta koduyla giriş yap').click();
  await page.locator('[name=email]').fill('test@example.com');
  await page.getByRole('button', { name: 'Kod gönder' }).click();
  await expect(page.locator('form')).toContainText('E-postadaki kod');
  await expect(page.locator('form')).toContainText('10 dakika');
});

test('Turkish login explains a rejected password', async ({ page }) => {
  await page.route('**/v1/auth/login', (route) =>
    route.fulfill({ status: 401, json: { error: { code: 'INVALID_CREDENTIALS' } } }),
  );
  await page.goto('/tr/login');
  await enlarge(page);
  await page.locator('[name=email]').fill('test@example.com');
  await page.locator('[name=password]').fill('invalid-example');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(page.locator('form')).toContainText('E-posta adresi veya şifre yanlış.');
});

test('Turkish password recovery and account creation', async ({ page }) => {
  await page.goto('/tr/forgot-password');
  await enlarge(page);
  await expect(page.locator('h1')).toHaveText('Şifreyi sıfırla');
  await page.goto('/tr/register');
  await enlarge(page);
  await expect(page.locator('form')).toContainText('En az 10 karakter');
});
