import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { mockBookingAccount } from './booking-account';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const cut = {
  id: 'cut',
  name: 'Strzyżenie',
  priceGrosze: 5000,
  priceFromGrosze: 5000,
  priceToGrosze: 6500,
  durationMinutes: 45,
};
const beard = { ...cut, id: 'beard', name: 'Broda', priceToGrosze: 5000 };
const solo = { ...beard, id: 'solo', name: 'Masaż' };
for (const width of [320, 390]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 800 }, locale: 'pl-PL' });
    test('prices, categories and both booking entrances', async ({ page }) => {
      await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
      await page.route('**/v1/public/locations/studio-nh', (r) =>
        r.fulfill({
          json: {
            slug: 'studio-nh',
            name: 'Studio NH',
            timezone: 'Europe/Warsaw',
            currency: 'PLN',
            categories: [{ id: 'hair', name: 'Włosy' }],
            services: [beard, solo, { ...cut, categoryId: 'hair' }],
            photos: [],
            openingHours: [],
            languages: [],
            staff: ['Ola', 'Jan'].map((name, i) => ({
              id: name,
              displayName: name,
              languages: [],
              specialties: [],
              serviceIds: i ? ['cut', 'beard'] : ['cut', 'beard', 'solo'],
              prices: i ? [{ serviceId: 'cut', priceGrosze: 6500 }] : [],
            })),
          },
        }),
      );
      await mockBookingAccount(page);
      await page.goto(app.url + '/pl/b/studio-nh');
      const book = page.getByRole('button', { name: pl.salon.book, exact: true });
      await expect(book).toBeVisible();
      await page.evaluate(() => {
        for (const sheet of document.styleSheets)
          for (const rule of sheet.cssRules) {
            if (!(rule instanceof CSSStyleRule)) continue;
            for (const prop of ['font-size', 'line-height']) {
              const value = rule.style.getPropertyValue(prop);
              if (value.endsWith('px'))
                rule.style.setProperty(prop, parseFloat(value) * 1.3 + 'px');
            }
          }
      });
      const categories = page.getByText(/^(Włosy|Inne)$/);
      await expect(categories).toHaveText(['Włosy', 'Inne']);
      const service = page.getByRole('button', { name: cut.name, exact: true });
      await expect(service).toContainText(/od 50\s*zł/);
      await expect(page.getByText('Ceny specjalistów')).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Ceny specjalistów/ })).toHaveCount(0);
      await expect(page.getByText(/65\s*zł/)).toHaveCount(0);
      for (const name of [cut.name, solo.name]) {
        await page.getByRole('button', { name, exact: true }).click();
        await expect(page.getByRole('heading', { name: pl.book.chooseMaster })).toBeVisible();
        if (name === cut.name) {
          await expect(page.getByRole('button', { name: /^Ola, .*50\s*zł/ })).toBeVisible();
          await expect(page.getByRole('button', { name: /^Jan, .*65\s*zł/ })).toBeVisible();
        }
        await expect(
          page.getByTestId('booking-step-footer').getByText(name, { exact: true }),
        ).toBeVisible();
        await page.getByRole('button', { name: pl.book.back, exact: true }).click();
        await expect(book).toBeVisible();
      }
      await book.click();
      await expect(page.getByRole('heading', { name: pl.book.pickService })).toBeVisible();
      await expect(categories).toHaveText(['Włosy', 'Inne']);
      await expect(page.getByRole('button', { name: /^Strzyżenie,/ })).toContainText(/od 50\s*zł/);
      await expect(page.getByText(pl.book.allStaff, { exact: true })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });
  });
}
