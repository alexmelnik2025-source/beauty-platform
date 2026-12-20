import { expect, test } from '@playwright/test';
import { serveApp } from './mobile-app';
import { enlargeText } from './app-audit-client-fixture';
import { mockBookingSteps } from './booking-steps-fixture';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test('four Polish booking steps at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 750 });
    const { path } = await mockBookingSteps(page, '11:00', {
      mood: false,
      note: false,
      drinks: [],
    });
    let released = false;
    await page.route('**/v1/public/holds/nz/release', (r) => {
      expect(r.request().postDataJSON()).toEqual({ holdToken: 'token' });
      released = true;
      return r.fulfill({ status: 204 });
    });
    await page.goto(app.url + path);
    await enlargeText(page.getByRole('heading', { name: 'Wybierz mistrza', exact: true }), width);
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
    const footer = page.getByTestId('booking-step-footer');
    async function checkStep(n: number, title: string) {
      await expect(page.getByText('Krok ' + n + ' z 4', { exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      const summary = n >= 3 ? page.getByText(/^Strzyżenie · Ola ·/) : footer;
      await expect(summary).toContainText('Strzyżenie');
      await expect(summary).toContainText(/80\s*zł/);
      await expect(
        footer.getByRole('button', { name: n === 4 ? 'Zarezerwuj' : 'Dalej', exact: true }),
      ).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
    await checkStep(1, 'Wybierz mistrza');
    const cards = page.getByRole('button', { name: /^(Dowolny mistrz,|Ola,|Jan,)/ });
    await expect(cards.first()).toHaveAccessibleName(/Dowolny mistrz, Najszybszy wolny termin/);
    await expect(cards.nth(1)).toHaveAccessibleName(/Ola,.*★ 4,8.*80\s*zł/);
    await cards.first().click();
    await checkStep(2, 'Wybierz termin');
    await button('‹ Wróć').click();
    await checkStep(1, 'Wybierz mistrza');
    await button('Dalej').click();
    await expect(button('11:00')).toBeVisible();
    await button('Dalej').click();
    await checkStep(3, 'Twoja wizyta');
    await page.getByLabel('Imię i nazwisko', { exact: true }).fill('Anna Nowak');
    await page.getByLabel('Telefon', { exact: true }).fill('600100200');
    await button('Dalej').click();
    await checkStep(4, 'Podsumowanie');
    await expect(page.getByText(/^Strzyżenie · Ola ·/)).toBeVisible();
    await expect(page.getByText(/^11:00 ·/)).toBeVisible();
    await expect(footer).toContainText(/80\s*zł/);
    await expect(footer).toContainText('płatność w salonie');
    await expect(footer).not.toContainText(/Strzyżenie|Ola|11:00/);
    await button('‹ Wróć').click();
    await checkStep(3, 'Twoja wizyta');
    await expect(page.getByLabel('Telefon', { exact: true })).toHaveValue('600100200');
    await button('Zamknij').click();
    await expect(footer).toHaveCount(0);
    await expect.poll(() => released).toBe(true);
  });
}
