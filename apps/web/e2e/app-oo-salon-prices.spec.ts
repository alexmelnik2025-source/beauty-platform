import { expect, test } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test('service prices and selected salon tab at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const services = [
      { id: 'cut', name: 'Strzyżenie', priceGrosze: 12000, priceToGrosze: 14500 },
      { id: 'beard', name: 'Broda', priceGrosze: 9950, priceToGrosze: 9950 },
    ].map((s) => ({ ...s, durationMinutes: 45, priceFromGrosze: s.priceGrosze }));
    await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
    await page.route('**/v1/public/locations/studio-oo', (r) =>
      r.fulfill({
        json: {
          slug: 'studio-oo',
          name: 'Studio OO',
          currency: 'PLN',
          timezone: 'Europe/Warsaw',
          services,
          categories: [],
          photos: [],
          openingHours: [],
          languages: [],
          staff: ['Ola', 'Jan'].map((name, i) => ({
            id: name,
            displayName: name,
            languages: [],
            specialties: [],
            serviceIds: ['cut', 'beard'],
            prices: i ? [{ serviceId: 'cut', priceGrosze: 14500 }] : [],
          })),
        },
      }),
    );
    await page.goto(app.url + '/pl/b/studio-oo');
    await enlargeText(page.getByRole('heading', { name: 'Studio OO' }), width);
    for (const [name, detail] of [
      ['Strzyżenie', 'od 120 zł · 45 min'],
      ['Broda', 'od 99,50 zł · 45 min'],
    ] as const) {
      const row = page.getByRole('button', { name, exact: true });
      await expect(row).toHaveAccessibleDescription(detail);
      const label = row.getByText(name, { exact: true });
      const meta = row.getByText(detail, { exact: true });
      const pill = row.getByText('Zapisz', { exact: true });
      await expect(pill.locator('..')).toHaveCSS('background-color', 'rgb(17, 17, 17)');
      const [title, subtitle, action] = await Promise.all([
        label.boundingBox(),
        meta.boundingBox(),
        pill.boundingBox(),
      ]);
      expect(subtitle!.y).toBeGreaterThan(title!.y);
      expect(action!.x).toBeGreaterThanOrEqual(subtitle!.x + subtitle!.width);
      expect(action!.x + action!.width).toBeLessThanOrEqual(width);
    }
    await expect(page.getByRole('button', { name: 'Ceny specjalistów, Strzyżenie' })).toHaveCount(
      0,
    );
    await expect(page.getByText('Ceny specjalistów')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(/PLN|,00/);
    const tabs = page.getByRole('tablist');
    for (const name of ['Usługi', 'Zespół', 'Opinie', 'Usługi']) {
      const tab = tabs.getByRole('tab', { name, exact: true });
      await tab.click();
      await expect(tabs.getByRole('tab', { selected: true })).toHaveText(name);
      const highlight = tab.locator(':scope > div').first();
      await expect(highlight).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(highlight).not.toHaveCSS('box-shadow', 'none');
      await expect(tab.getByText(name)).toHaveCSS('color', 'rgb(17, 17, 17)');
      await expect(tab.getByText(name)).toHaveCSS('font-weight', '700');
    }
  });
}
