import { expect, test, type Locator } from '@playwright/test';
import { expectFits } from './app-audit-client-fixture';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/**', (r) =>
    r.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } }),
  );
});
async function doubleText(sample: Locator) {
  await expect(sample).toBeVisible();
  // Measure before the layout responds to the new text size.
  const [normal, enlarged] = await sample.evaluate((el) => {
    const normal = parseFloat(getComputedStyle(el).fontSize);
    const style = document.createElement('style');
    style.textContent = '* { -webkit-text-size-adjust: 200% !important }';
    document.head.append(style);
    return [normal, parseFloat(getComputedStyle(el).fontSize)] as const;
  });
  expect(enlarged).toBeCloseTo(normal * 2, 1);
}
const product = {
  id: 'mask',
  category: 'beard',
  name: 'Maska IntensywnieRegenerującaDoWłosówWysokoporowatych',
  brand: 'Pracownia Kosmetyczna',
  photoId: 'mask-photo',
  priceGrosze: 4900,
  available: true,
};
const salon = {
  name: 'Pracownia Pielęgnacji Włosów',
  slug: 'pracownia',
  city: 'Warszawa',
  addressLine: 'ul. Prosta 5',
};
test.beforeEach(async ({ page }) => {
  const start = new Date(Date.now() + 7 * 86400000).toISOString();
  const visit = {
    id: 'upcoming',
    status: 'confirmed',
    start,
    date: start.slice(0, 10),
    time: '10:00',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    salon,
    service: { id: 'cut', name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 7000 },
    staff: { id: 'ola', displayName: 'Ola' },
    canChangeWishes: true,
    wishes: { mood: null, drink: null, note: null },
    wishQuestions: { mood: true, drinks: ['tea'], note: true },
    coupons: [],
    discountGrosze: 0,
  };
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'hx'));
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ json: { email: 'client@example.com', locale: 'pl' } }),
  );
  await page.route('**/v1/client/waitlist', (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/me/summary', (r) => r.fulfill({ json: { completed: 0 } }));
  await page.route('**/v1/client/appointments?scope=past', (r) =>
    r.fulfill({ json: { items: [] } }),
  );
  await page.route('**/v1/client/appointments?scope=' + visit.id, (r) =>
    r.fulfill({ json: { items: [visit] } }),
  );
  await page.route('**/v1/client/appointments/' + visit.id, (r) => r.fulfill({ json: visit }));
  await page.route('**/v1/public/photos/*', (r) =>
    r.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>',
    }),
  );
});
test('visit products at 200% on 320px', async ({ page }) => {
  let reserved = false;
  await page.route('**/v1/client/appointments/upcoming/products', (r) => {
    if (r.request().method() === 'POST') {
      expect(r.request().postDataJSON()).toMatchObject({ productId: product.id });
      reserved = true;
    }
    return r.fulfill({
      json: {
        currency: 'PLN',
        canChange: true,
        available: [product],
        totalGrosze: reserved ? 4900 : 0,
        reservations: reserved
          ? [
              {
                ...product,
                productId: product.id,
                status: 'reserved',
                quantity: 1,
                unitPriceGrosze: product.priceGrosze,
                totalGrosze: 4900,
              },
            ]
          : [],
      },
    });
  });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await page.getByRole('button', { name: /Strzyżenie, Pracownia/ }).click();
  const card = page.getByTestId('visit-products');
  const add = card.getByRole('button', { name: '+ Dodaj produkt do tej wizyty' });
  await doubleText(card.getByRole('heading'));
  await expectFits(add);
  await add.click();
  const picker = page.getByTestId('visit-product-picker');
  const name = picker.getByText(product.name, { exact: true });
  await expectFits(name);
  await expect.poll(async () => (await name.boundingBox())?.width).toBeGreaterThan(200);
  await picker.getByRole('textbox').fill('Maska');
  await picker.getByRole('button', { name: 'Odbiorę przy wizycie: ' + product.name }).click();
  await expectFits(picker.getByText('1', { exact: true }));
  await expectFits(picker.getByText(/płatność w salonie/));
  await picker.getByRole('button', { name: 'Gotowe' }).click();
  await expectFits(card.getByText(product.name, { exact: true }));
  await expectFits(card.getByRole('button', { name: 'Zrezygnuj: ' + product.name }));
});
test('profile icons leave room for labels at 200% on 320px', async ({ page }) => {
  await page.goto(app.url);
  await openClientTab(page, 'profile');
  const language = page.getByRole('button', { name: 'Język', exact: true });
  await doubleText(language.getByText('Język'));
  for (const label of ['Język', 'Zgody']) {
    const row = page.getByRole('button', {
      name: label === 'Zgody' ? 'Dane i zgody' : label,
      exact: true,
    });
    const icon = row.locator('[aria-hidden=true]').first();
    await expect.poll(async () => (await icon.boundingBox())?.width).toBeLessThan(30);
    await expect(icon.locator('img')).toHaveCSS('width', '16px');
    const text = row.getByText(label, { exact: true });
    await expectFits(text);
    const box = (await icon.boundingBox())!;
    expect(box.x + box.width).toBeLessThan((await text.boundingBox())!.x);
  }
  await language.click();
  await expectFits(page.getByRole('button', { name: 'UA · Українська' }));
});
