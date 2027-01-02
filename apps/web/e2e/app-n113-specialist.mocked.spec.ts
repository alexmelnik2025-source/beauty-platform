import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, openAuditSalon, useAuditPreview } from './audit-business';

const url = useAuditPreview();

for (const locale of ['pl', 'de'] as const)
  for (const width of [320, 390])
    for (const colorScheme of ['light', 'dark'] as const) {
      test.describe(`N113 ${locale} ${width}px ${colorScheme}`, () => {
        test.use({ locale, viewport: { width, height: 800 }, colorScheme, isMobile: true });

        test('a specialist sees personal clients and retail prices only', async ({ page }) => {
          const t = DICTIONARIES[locale];
          await installAuditSession(page, 'staff', { viewAllAppointments: false });
          const forbidden: string[] = [];
          page.on('request', (request) => {
            const path = new URL(request.url()).pathname;
            if (
              // "Plan dnia" answers with the specialist's own figures (N34); no other report is asked for.
              /\/organizations\/org\/(customers|locations\/loc\/(reports(?!\/plan$)|products|staff-alert-settings|shop\/catalog\/form))(\/|$)/.test(
                path,
              )
            )
              forbidden.push(path);
          });

          const own = {
            id: 'own',
            name: 'Jan Testowy',
            visits: 1,
            lastVisitAt: '2026-12-01T10:00:00Z',
          };
          await page.route('**' + auditBase + '/my-clients?*', (route) => {
            const search = new URL(route.request().url()).searchParams.get('search');
            const items = search === 'Ewa' ? [] : [own];
            return route.fulfill({ json: { items, total: items.length } });
          });
          // Even a stale product with a cost field must only show its retail price.
          const product = {
            id: 'wax',
            name: 'Pomada',
            priceGrosze: 4567,
            available: 5,
            purchasePriceGrosze: 2134,
          };
          await page.route('**' + auditBase + '/counter-sales/products', (route) =>
            route.fulfill({ json: { products: [product] } }),
          );

          await openAuditSalon(page, url());
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          const tab = (name: string) => page.getByRole('tab', { name, exact: true });
          await tab(t.navigation.more).click();
          await expect(button(t.mySpace.myClients)).toBeVisible();
          await expect(tab(t.clients.open)).toHaveCount(0);
          await expect(tab(t.shop.open)).toHaveCount(0);
          for (const name of [
            t.clients.open,
            t.reports.open,
            t.navigation.settings,
            t.businessMenu.shopSettings,
            t.navigation.inventory,
            t.navigation.products,
          ])
            await expect(button(name)).toHaveCount(0);
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
          ).toBeLessThanOrEqual(width);

          await button(t.mySpace.myClients).click();
          await expect(page.getByRole('button', { name: /^Jan Testowy/ })).toBeVisible();
          await page.getByRole('textbox', { name: t.mySpace.clientName }).fill('Ewa');
          await expect(page.getByText(t.mySpace.nobody, { exact: true })).toBeVisible();
          await expect(page.getByText(/Ewa Testowa/)).toHaveCount(0);
          await button('‹ ' + t.navigation.more).click();

          await button(t.shop.open).click();
          await expect(page.getByText(product.name, { exact: true })).toBeVisible();
          await expect(page.getByText(/45[,.]67/)).toBeVisible();
          await expect(page.getByText(/21[,.]34/)).toHaveCount(0);
          await expect(page.getByTestId('products-stock-value')).toHaveCount(0);
          expect(forbidden).toEqual([]);
        });
      });
    }
