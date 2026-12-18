import { expect, test } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test.describe('Location arrow at ' + width, () => {
    test.use({ viewport: { width, height: 740 }, isMobile: true, locale: 'pl-PL' });
    test('compact pill keeps a full touch target at 130% text', async ({ page }) => {
      await page.route('**/v1/public/locations?*', (route) =>
        route.fulfill({
          json: { items: [], pageCount: 1, openNowCount: 0, total: 0 },
        }),
      );
      await page.goto(app.url);
      const button = page.getByRole('button', {
        name: 'Lokalizacja: Warszawa, zmień',
        exact: true,
      });
      const arrow = button.locator('svg[aria-hidden="true"]');
      await expect(arrow.locator('path')).toBeVisible();
      await expect(button).not.toContainText('📍');
      const label = button.getByText('Warszawa', { exact: true });
      await expect(label).toHaveCSS('font-size', '13px');
      await expect(arrow.locator('..')).toHaveCSS('height', '26px');
      await enlargeText(label, width);
      await expect(button).toBeInViewport({ ratio: 1 });
      const box = await button.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
      await button.click({ position: { x: 22, y: 2 } });
      await expect(page.getByRole('textbox', { name: 'Inne miasto lub dzielnica' })).toBeVisible();
    });
  });
}
