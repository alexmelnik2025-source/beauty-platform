import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test('salon sections, persistent booking and specialist preset at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const services = Array.from({ length: 12 }, (_, i) => ({
      id: String(i),
      name: 'Cięcie ' + i,
      durationMinutes: 30,
      categoryId: i < 10 ? 'hair' : 'beard',
      priceGrosze: 5000,
      priceFromGrosze: 5000,
      priceToGrosze: 6000,
    }));
    await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
    const person = { id: 'np', email: 'np@example.test', locale: 'pl' };
    await page.route('**/v1/client/auth/code', (r) =>
      r.fulfill({ json: { codeExpiresAt: new Date(Date.now() + 600_000).toISOString() } }),
    );
    await page.route('**/v1/client/auth/verify', (r) =>
      r.fulfill({ json: { person, token: 'np-session' } }),
    );
    await page.route('**/v1/public/locations/studio-np', (r) =>
      r.fulfill({
        json: {
          name: 'Studio NP',
          slug: 'studio-np',
          timezone: 'Europe/Warsaw',
          currency: 'PLN',
          city: 'Warszawa',
          categories: [
            { id: 'hair', name: 'Włosy' },
            { id: 'beard', name: 'Broda' },
          ],
          services,
          photos: [],
          openingHours: [],
          languages: [],
          staff: [
            {
              id: 'ola',
              displayName: 'Ola',
              serviceIds: services.map((s) => s.id),
              specialties: [],
              languages: [],
              prices: [],
            },
          ],
        },
      }),
    );
    await page.route('**/v1/public/locations/studio-np/reviews*', (r) =>
      r.fulfill({
        json: {
          enabled: true,
          average: 5,
          count: 1,
          stars: [0, 0, 0, 0, 1],
          staff: [],
          nextBefore: null,
          items: [
            {
              id: 'one',
              rating: 5,
              text: 'Polecam',
              reply: 'Dziękujemy',
              staffId: 'ola',
              staffName: 'Ola',
              serviceName: 'Cięcie',
              createdAt: '2026-12-01T10:00:00Z',
            },
          ],
        },
      }),
    );
    await page.goto(app.url + '/pl/b/studio-np');
    const tabs = page.getByRole('tablist');
    await expect(tabs.getByRole('tab')).toHaveText(['Usługi', 'Zespół', 'Opinie', 'O salonie']);
    await page.evaluate(() => {
      for (const sheet of document.styleSheets)
        for (const rule of sheet.cssRules)
          if (rule instanceof CSSStyleRule)
            for (const property of ['font-size', 'line-height']) {
              const value = rule.style.getPropertyValue(property);
              if (value.endsWith('px'))
                rule.style.setProperty(property, parseFloat(value) * 1.3 + 'px');
            }
    });
    const reserve = page.getByRole('button').filter({ hasText: 'Zarezerwuj' });
    await expect(reserve).toBeInViewport();
    await expect(page.getByRole('button', { name: /^Cięcie \d+$/ })).toHaveCount(9);
    await page.getByRole('button', { name: 'Wszystkie usługi (12)' }).click();
    await expect(page.getByRole('button', { name: /^Cięcie \d+$/ })).toHaveCount(12);
    await page.getByRole('button', { name: 'Broda', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Cięcie \d+$/ })).toHaveCount(2);
    await tabs.getByRole('tab', { name: 'Opinie' }).click();
    await expect(page.getByText('Dziękujemy', { exact: true })).toBeInViewport();
    await tabs.getByRole('tab', { name: 'O salonie' }).click();
    await expect(page.getByRole('heading', { name: 'Godziny otwarcia' })).toBeInViewport();
    await expect(tabs).toBeInViewport();
    await tabs.getByRole('tab', { name: 'Zespół' }).click();
    const ola = page.getByRole('button', { name: 'Ola', exact: true });
    await expect(ola).toBeInViewport();
    await expect(reserve).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await ola.click();
    await page.getByRole('textbox', { name: pl.signIn.email, exact: true }).fill(person.email);
    await page.getByRole('button', { name: pl.signIn.sendCode, exact: true }).click();
    await page.getByLabel(pl.signIn.code, { exact: true }).fill('123456');
    await page.getByRole('button', { name: pl.signIn.confirm, exact: true }).click();
    await expect(page.getByTestId('qr-staff')).toContainText('Ola');
  });
}
