import { expect, test } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  for (const scenario of ['select', 'skip', 'no questions'] as const) {
    test(`Polish wishes: ${scenario} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 750 });
      const asking = scenario !== 'no questions';
      const { path, slot, service, staff } = await mockBookingSteps(page, '11:00', {
        mood: asking,
        note: asking,
        drinks: [],
        drinkMenu: asking ? [{ id: 'latte', name: 'Latte', photoUrl: null }] : [],
      });
      await page.route('**/v1/client/holds/nz/confirm', (r) =>
        r.fulfill({
          json: {
            manageToken: 'ov',
            appointment: { id: 'visit', status: 'confirmed', ...slot, service, staff },
          },
        }),
      );
      await page.goto(app.url + path);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const heading = (name: string) => page.getByRole('heading', { name, exact: true });
      await enlargeText(heading('Wybierz specjalistę'), width);
      await button('Dalej').click();
      await button('11:00').click();
      await page.getByLabel('Imię i nazwisko', { exact: true }).fill('Anna Nowak');
      await page.getByLabel('Telefon', { exact: true }).fill('600100200');
      await button('Dalej').click();
      const row = page.getByTestId('summary-wishes');
      await expect(heading('Podsumowanie')).toBeVisible();
      await expect(row).toHaveCount(asking ? 1 : 0);
      if (asking) {
        await row.click();
        await expect(heading('Jak chcesz spędzić wizytę?')).toBeVisible();
        for (const label of ['Porozmawiać', 'W ciszy', 'Odpocząć']) {
          await expect(button(label)).toBeVisible();
          expect((await button(label).boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        await button('W ciszy').click();
        await expect(button('W ciszy')).toHaveAttribute('aria-pressed', 'true');
        await page.getByLabel('Coś, o czym specjalista powinien wiedzieć?').fill('Bez lakieru');
        await button(scenario === 'skip' ? 'Pomiń' : 'Latte').click();
      }
      await expect(heading('Podsumowanie')).toBeVisible();
      for (const label of ['W ciszy', 'Latte', 'Bez lakieru']) {
        await expect(row.getByText(label)).toHaveCount(scenario === 'select' ? 1 : 0);
      }
      const confirmation = page.waitForRequest('**/v1/client/holds/nz/confirm');
      await button('Umów wizytę').click();
      const payload = (await confirmation).postDataJSON();
      if (!asking) expect(payload.wishes).toBeUndefined();
      else
        expect(payload.wishes).toEqual(
          scenario === 'select'
            ? { mood: 'quiet', drink: null, drinkId: 'latte', note: 'Bez lakieru' }
            : { mood: null, drink: null, note: null },
        );
    });
  }
}
