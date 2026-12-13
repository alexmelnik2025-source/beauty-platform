import { expect, test } from '@playwright/test';
import { serveApp } from './mobile-app';
import { enlargeText } from './app-audit-client-fixture';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test.describe(`Polski · ${width}px`, () => {
    test.use({ viewport: { width, height: 844 }, locale: 'pl-PL' });
    test('the visit product list preference survives a restart', async ({ page }) => {
      const label = 'Otrzymuj listę produktów użytych podczas wizyty';
      const person = {
        id: 'ou-client',
        email: 'ou@example.com',
        locale: 'pl',
        receiveVisitSummary: true,
      };
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ou-session'));
      await page.route('**/v1/client/appointments?scope=*', (route) =>
        route.fulfill({ json: { items: [] } }),
      );
      await page.route('**/v1/client/waitlist', (route) => route.fulfill({ json: { items: [] } }));
      // The Profil tab's client card reads the name from the latest salon card.
      await page.route('**/v1/client/me/contact', (route) =>
        route.fulfill({ json: { email: person.email, name: null, phone: null } }),
      );
      await page.route('**/v1/client/me', (route) => {
        if (route.request().method() === 'PATCH') {
          expect(route.request().postDataJSON()).toEqual({ receiveVisitSummary: false });
          person.receiveVisitSummary = false;
        }
        return route.fulfill({ json: person });
      });
      const openSettings = async () => {
        await page.getByRole('tab', { name: 'Profil', exact: true }).click();
        await page.getByRole('button', { name: 'Dane i zgody', exact: true }).click();
      };
      await page.goto(app.url);
      await openSettings();
      await enlargeText(page.getByText(label, { exact: true }), width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const toggle = page.getByRole('switch', { name: label });
      await expect(toggle).toBeChecked();
      await toggle.click();
      await expect.poll(() => person.receiveVisitSummary).toBe(false);
      await page.reload();
      await openSettings();
      await expect(toggle).toBeEnabled();
      await expect(toggle).not.toBeChecked();
    });
  });
}
