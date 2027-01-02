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
  test('Polish booking details and confirmation at ' + width + 'px', async ({ page, context }) => {
    await page.setViewportSize({ width, height: 750 });
    const { path, slot, service, staff } = await mockBookingSteps(page, '17:00');
    await page.route('**/v1/client/holds/nz/confirm', (r) =>
      r.fulfill({
        json: {
          manageToken: 'op',
          appointment: { id: 'visit', status: 'confirmed', ...slot, service, staff },
        },
      }),
    );
    await context.route('**/calendar.ics', (r) => r.fulfill({ body: 'Calendar' }));
    await context.route('https://www.google.com/maps/**', (r) => r.fulfill({ body: 'Map' }));
    await page.goto(app.url + path);
    await enlargeText(page.getByRole('heading', { name: 'Wybierz specjalistę' }), width);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    async function current(n: number, title: string) {
      await expect(page.getByText('Krok ' + n + ' z 4', { exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    }
    await current(1, 'Wybierz specjalistę');
    await button('Dalej').click();
    await current(2, 'Wybierz termin');
    await page
      .getByText('Po południu', { exact: true })
      .locator('..')
      .getByRole('button', { name: '17:00' })
      .click();
    await current(3, 'Twoja wizyta');
    await expect(page.getByText(/Strzyżenie/)).toHaveCount(1);
    await page.getByLabel('Imię i nazwisko', { exact: true }).fill('Anna Nowak');
    await page.getByLabel('Telefon', { exact: true }).fill('600100200');
    await button('Dalej').click();
    await current(4, 'Podsumowanie');
    await page.getByTestId('summary-wishes').click();
    const wish = button('Pomiń');
    await wish.scrollIntoViewIfNeeded();
    const wishBox = await wish.boundingBox();
    expect(wishBox!.y + wishBox!.height).toBeLessThanOrEqual(
      (await button('Dalej').boundingBox())!.y,
    );
    await wish.click();
    await current(4, 'Podsumowanie');
    await button('Umów wizytę').click();
    for (const label of ['Dodaj do kalendarza', 'Jak dojechać']) {
      await page.evaluate(() => {
        const open = window.open;
        window.open = () => {
          window.open = open;
          throw new Error('Cannot open this link');
        };
      });
      const action = button(label);
      await action.click();
      await expect(action.locator('..').getByRole('alert')).toBeVisible();
    }
    const calendar = page.waitForEvent('popup');
    await button('Dodaj do kalendarza').click();
    await expect(await calendar).toHaveURL(/\/op\/calendar\.ics$/);
    await expect(page.getByRole('status')).toHaveText('Dodano do kalendarza');
    const map = page.waitForEvent('popup');
    await button('Jak dojechać').click();
    await expect(await map).toHaveURL(/google\.com\/maps\/dir\/.*Warszawa/);
  });
}
