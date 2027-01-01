import { expect, test } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test('salon tabs and voucher at 100% and 130% on ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    const base = '**/v1/public/locations/studio-sp';
    await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
    await page.route(base, (r) =>
      r.fulfill({
        json: {
          slug: 'studio-sp',
          name: 'Studio SP',
          currency: 'PLN',
          timezone: 'Europe/Warsaw',
          addressLine: 'Jasna 2',
          city: 'Warszawa',
          description: 'Studio przy rynku',
          languages: ['pl'],
          photos: [],
          categories: [],
          openingHours: [],
          services: [],
          staff: Array.from({ length: 10 }, (_, i) => ({
            id: String(i),
            displayName: 'Ola ' + i,
            serviceIds: [],
            languages: [],
            specialties: [],
            prices: [],
          })),
        },
      }),
    );
    await page.route(base + '/reviews*', (r) =>
      r.fulfill({
        json: {
          enabled: true,
          count: 0,
          average: null,
          items: [],
          staff: [],
          stars: [0, 0, 0, 0, 0],
          nextBefore: null,
        },
      }),
    );
    await page.goto(app.url + '/pl/b/studio-sp');
    const bar = page.getByRole('tablist');
    const tabs = bar.getByRole('tab');
    await expect(tabs).toHaveText(['Usługi', 'Zespół', 'Opinie', 'O salonie']);
    await expect(page.getByRole('button', { name: /^O salonie/ })).toHaveCount(0);
    await expect(page.getByText('Studio przy rynku')).toBeVisible();
    for (const large of [false, true]) {
      if (large) await enlargeText(bar.getByText('Usługi'), width);
      await expect
        .poll(() =>
          tabs.evaluateAll((items) => {
            const first = items[0]!.getBoundingClientRect();
            return items.every((item) => {
              const rect = item.getBoundingClientRect();
              const label = item.lastElementChild!;
              return (
                rect.y === first.y &&
                Math.abs(rect.width - first.width) < 1 &&
                label.scrollWidth <= label.clientWidth + 1 &&
                label.clientWidth <= rect.width &&
                rect.height >= 44
              );
            });
          }),
        )
        .toBe(true);
      await tabs.nth(1).click();
      await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
      await page.mouse.move(width / 2, 300);
      await page.mouse.wheel(0, 2000);
      await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
      await expect(tabs.last()).toBeInViewport({ ratio: 0.99 });
      await expect(bar).toBeInViewport();
      await tabs.first().click();
      await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    }
    await tabs.last().click();
    // The shop has its own tab, and a salon without products has none.
    await expect(page.getByText('Sklep salonu')).toHaveCount(0);
    await expect(page.getByText('Poleć salon znajomym')).toBeInViewport();
    await expect(page.getByText('Sprawdź, ile na niej zostało')).toBeInViewport();
    await page.getByRole('button', { name: 'Mam kartę podarunkową' }).click();
    const code = page.getByRole('textbox', { name: 'Kod karty podarunkowej' });
    await expect(code).toBeVisible();
    await expect(code).toBeFocused();
    await code.fill('ABCD');
    const submit = page.getByRole('button', { name: 'Sprawdź', exact: true });
    await expect(submit).toBeEnabled();
    await page.setViewportSize({ width, height: 420 });
    await expect(code).toBeInViewport({ ratio: 0.99 });
    await expect(submit).toBeInViewport({ ratio: 0.99 });
    await submit.click({ trial: true });
    await expect(code).toBeFocused();
    await page.getByRole('button', { name: 'Zamknij', exact: true }).click();
    await expect(code).toHaveCount(0);
    await tabs.nth(1).click();
  });
}
