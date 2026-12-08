import { expect, test } from '@playwright/test';
import { serveApp } from './mobile-app';
import { enlargeText } from './app-audit-client-fixture';
import { mockBookingAccount } from './booking-account';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test('four Polish booking steps at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 750 });
    await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [], salons: [] } }));
    await mockBookingAccount(page);
    const serviceId = 'aaaaaaaa-aaaa-4444-8888-aaaaaaaaaaaa';
    const date = '2027-01-12';
    const service = {
      id: serviceId,
      name: 'Strzyżenie',
      durationMinutes: 30,
      priceGrosze: 8000,
      priceFromGrosze: 8000,
      priceToGrosze: 8000,
    };
    const staff = ['Ola', 'Jan'].map((displayName) => ({
      id: displayName,
      displayName,
      prices: [],
      serviceIds: [serviceId],
      specialties: [],
      languages: [],
      rating: 4.8,
      reviewCount: 5,
    }));
    const base = '**/v1/public/locations/studio-nz';
    const slot = { date, time: '11:00', start: date + 'T10:00:00Z', staffIds: ['Ola'] };
    await page.clock.setFixedTime(new Date(date + 'T07:00:00Z'));
    await page.route(base, (r) =>
      r.fulfill({
        json: {
          slug: 'studio-nz',
          name: 'Studio NZ',
          currency: 'PLN',
          timezone: 'Europe/Warsaw',
          services: [service],
          categories: [],
          staff,
          wishQuestions: { note: true, mood: true, drinks: [] },
        },
      }),
    );
    await page.route(base + '/availability?*', (r) => r.fulfill({ json: { slots: [slot] } }));
    await page.route(base + '/holds', (r) =>
      r.fulfill({
        json: {
          ...slot,
          holdId: 'nz',
          holdToken: 'token',
          expiresAt: new Date(date + 'T07:10:00Z').toISOString(),
          staffName: 'Ola',
          serviceName: service.name,
          currency: 'PLN',
          priceGrosze: 8000,
          listPriceGrosze: null,
        },
      }),
    );
    let released = false;
    await page.route('**/v1/public/holds/nz/release', (r) => {
      expect(r.request().postDataJSON()).toEqual({ holdToken: 'token' });
      released = true;
      return r.fulfill({ status: 204 });
    });
    await page.goto(app.url + '/pl/b/studio-nz?service=' + serviceId);
    await enlargeText(page.getByRole('heading', { name: 'Wybierz mistrza', exact: true }), width);
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
    const footer = page.getByTestId('booking-step-footer');
    async function checkStep(n: number, title: string) {
      await expect(page.getByText('Krok ' + n + ' z 4', { exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await expect(footer).toContainText('Strzyżenie');
      await expect(footer).toContainText(/80\s*zł/);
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
    await expect(footer).toContainText('Ola');
    await expect(footer).toContainText('11:00');
    await button('‹ Wróć').click();
    await checkStep(3, 'Twoja wizyta');
    await expect(page.getByLabel('Telefon', { exact: true })).toHaveValue('600100200');
    await button('Zamknij').click();
    await expect(footer).toHaveCount(0);
    await expect.poll(() => released).toBe(true);
  });
}
