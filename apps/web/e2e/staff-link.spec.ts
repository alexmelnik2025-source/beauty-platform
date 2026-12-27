import { expect, test, type Page } from '@playwright/test';

/**
 * "Mój link do rezerwacji" of a specialist: /s/{salon}?utm_source=qr&staff=… The booking starts
 * with this specialist and their services; when that is impossible it is the usual choice, without
 * an error. The API answers are mocked; e2e/staff-qr.spec.ts covers the same with a real salon.
 */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, locale: 'pl-PL' });

const service = (id: string, name: string, categoryId: string) => ({
  id,
  name,
  categoryId,
  durationMinutes: 30,
  priceGrosze: 8000,
  priceFromGrosze: 8000,
  priceToGrosze: 9000,
});
const staff = (id: string, displayName: string, serviceIds: string[]) => ({
  id,
  displayName,
  serviceIds,
  prices: [],
  specialties: [],
  languages: [],
});

async function open(page: Page, staffId: string) {
  await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
  await page.route('**/v1/public/locations/studio-link', (route) =>
    route.fulfill({
      json: {
        slug: 'studio-link',
        name: 'Studio Link',
        addressLine: 'Rynek 1',
        city: 'Warszawa',
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        categories: [
          { id: 'hair', name: 'Włosy' },
          { id: 'beard', name: 'Broda' },
        ],
        services: [
          service('cut', 'Strzyżenie', 'hair'),
          service('trim', 'Trymowanie', 'beard'),
          service('shave', 'Golenie', 'beard'),
        ],
        staff: [
          staff('marek', 'Marek', ['cut', 'trim', 'shave']),
          staff('ola', 'Ola', ['cut', 'trim']),
          staff('ilian', 'Ilian', ['shave']),
        ],
      },
    }),
  );
  await page.route('**/v1/public/locations/studio-link/availability?*', (route) =>
    route.fulfill({ json: { slots: [] } }),
  );
  await page.goto(`/s/studio-link?utm_source=qr&staff=${staffId}`);
  await expect(page.getByRole('heading', { name: 'Studio Link' })).toBeVisible();
}

const names = (page: Page) => page.locator('.service-card .c-name');
const step = (page: Page) => page.locator('.progress [aria-current="step"]');
const pick = (page: Page, name: string) =>
  page.locator('.service-card .choice-list button').filter({ hasText: name }).click();

test('starts with the specialist and lists their services first', async ({ page }) => {
  await open(page, 'ilian');
  await expect(page.getByTestId('qr-staff')).toContainText('Ilian');
  await expect(names(page)).toHaveText(['Golenie', 'Trymowanie', 'Strzyżenie']);
  const times = page.waitForRequest((request) => request.url().includes('staffId=ilian'));
  await pick(page, 'Golenie');
  await times;
  await expect(step(page)).toHaveText('Termin');
});

test('a service the specialist does not do: the usual choice of who does it', async ({ page }) => {
  await open(page, 'ilian');
  await pick(page, 'Strzyżenie');
  await expect(step(page)).toHaveText('Specjalista');
  await expect(page.getByRole('button', { name: /Marek/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Ola/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Ilian/ })).toHaveCount(0);
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);
});

test('the client can choose someone else', async ({ page }) => {
  await open(page, 'ilian');
  await page.getByRole('button', { name: 'Inny specjalista' }).click();
  await expect(page.getByTestId('qr-staff')).toHaveCount(0);
  await expect(names(page)).toHaveText(['Strzyżenie', 'Trymowanie', 'Golenie']);
  await pick(page, 'Golenie');
  await expect(step(page)).toHaveText('Specjalista');
  await expect(page.getByRole('button', { name: /Marek/ })).toBeVisible();
});

// The public salon has only active specialists: a removed one is as unknown as a made-up one.
for (const id of ['removed', '', '%3Cb%3E'])
  test(`an unknown specialist "${id}": the usual booking without an error`, async ({ page }) => {
    await open(page, id);
    await expect(page.getByTestId('qr-staff')).toHaveCount(0);
    await expect(names(page)).toHaveText(['Strzyżenie', 'Trymowanie', 'Golenie']);
    await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);
    await pick(page, 'Strzyżenie');
    await expect(step(page)).toHaveText('Specjalista');
  });
