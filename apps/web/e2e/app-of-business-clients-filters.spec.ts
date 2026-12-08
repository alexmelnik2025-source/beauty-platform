import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
const t = DICTIONARIES.pl;
for (const width of [320, 390]) {
  test.describe('Klienci ' + width, () => {
    test.use({ viewport: { width, height: 700 }, isMobile: true, locale: 'pl-PL' });
    test('filters, clears, and resumes a draft only after Add', async ({ page }) => {
      const clients = [
        { id: 'a', name: 'Anna Żak 123' },
        { id: 'b', name: 'Jan Nowak' },
      ];
      await installAuditSession(page, 'owner');
      await page.route('**/organizations/org/customers?*', (route) =>
        route.fulfill({
          json: new URL(route.request().url()).searchParams.has('inactiveDays')
            ? clients.slice(1)
            : clients,
        }),
      );
      await page.goto(app.url);
      const tab = page.getByRole('tab', { name: t.clients.open, exact: true });
      await tab.click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      const button = (name: string | RegExp) =>
        page.getByRole('button', { name, exact: typeof name === 'string' });
      const anna = button('Karta klienta: Anna Żak 123');
      await expect(anna).toBeInViewport({ ratio: 1 });
      await expect(anna).toContainText('AŻ');
      await expect(button(t.clients.back)).toHaveCount(0);
      await expect(button(t.clients.find)).toHaveCount(0);
      await expect(button(t.clients.csv)).toHaveCount(0);
      await expect(page.getByRole('switch')).toHaveCount(3);
      await button('Filtry (0)').click();
      await expect(button(t.clients.csv)).toBeVisible();
      const inactive = page.getByRole('radio', { name: '60 dni', exact: true });
      await inactive.click();
      await button('Pokaż wyniki (1)').click();
      await expect(anna).toHaveCount(0);
      await expect(button('Karta klienta: Jan Nowak')).toBeInViewport();
      await button('60 dni ×').click();
      await expect(anna).toBeVisible();
      await button('Filtry (0)').click();
      await inactive.click();
      await expect(button('Pokaż wyniki (1)')).toBeVisible();
      await button(t.clients.clearFilters).click();
      await button('Pokaż wyniki (2)').click();
      await expect(anna).toBeVisible();
      await button(t.clientCard.add).click();
      const name = page.getByRole('textbox', { name: t.clientCard.name, exact: true });
      await name.fill('Łucja');
      await page.getByRole('tab', { name: t.navigation.calendar, exact: true }).click();
      await tab.click();
      await expect(name).toHaveCount(0);
      await expect(anna).toBeInViewport();
      await button(t.clientCard.add).click();
      await expect(name).toHaveValue('Łucja');
    });
  });
}
