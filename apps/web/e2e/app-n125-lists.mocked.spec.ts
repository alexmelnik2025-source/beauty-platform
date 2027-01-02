import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  salon,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const base = '**' + auditBase;
const date = '2027-01-12';
const appointments = Array.from({ length: 500 }, (_, i) => {
  // 25 specialists, each with 20 consecutive half-hour appointments (08:00 Warsaw).
  const start = Date.parse(date + 'T07:00:00Z') + Math.floor(i / 25) * 1_800_000;
  return {
    id: 'visit-' + i,
    date,
    time: new Date(start + 3_600_000).toISOString().slice(11, 16),
    start: new Date(start).toISOString(),
    end: new Date(start + 1_800_000).toISOString(),
    status: 'confirmed',
    durationMinutes: 30,
    paidAt: null,
    priceGrosze: 8000,
    version: 1,
    staff: { id: 'staff-' + (i % 25), displayName: 'Ada ' + (i % 25) },
    customer: { id: 'client-' + i, name: 'Aleksandra Konstantynopolska-Wierzbicka ' + i },
    service: {
      id: 'service-' + i,
      name: 'Koloryzacja z pielęgnacją IntensywnaRegeneracjaWłosówWysokoporowatych ' + i,
    },
  };
});
const products = Array.from({ length: 2000 }, (_, i) => ({
  id: 'product-' + i,
  name: 'Odżywka IntensywnaRegeneracjaWłosówWysokoporowatych bez spłukiwania ' + i,
  active: true,
  priceGrosze: 3900,
  stockQuantity: 5,
  lowStockAt: null,
  lowStock: false,
  supplier: null,
  barcode: null,
  purchasePriceGrosze: null,
  catalogProductId: null,
  inSalonShop: true,
  inMarketplace: false,
}));

for (const width of [320, 390])
  for (const locale of ['pl', 'de'] as const)
    for (const colorScheme of ['light', 'dark'] as const) {
      test.describe(`N125 ${width}px ${locale} ${colorScheme}`, () => {
        test.use({ viewport: { width, height: 844 }, isMobile: true, locale, colorScheme });
        const t = DICTIONARIES[locale];
        test.beforeEach(async ({ page }) => {
          await page.clock.setFixedTime(new Date(date + 'T06:00:00Z'));
          await installAuditSession(page, 'owner');
          await page.addInitScript(() => {
            const style = document.createElement('style');
            style.textContent = '* { -webkit-text-size-adjust: 130% !important }';
            document.addEventListener('DOMContentLoaded', () => document.head.append(style));
          });
        });

        test('empty day to 500 visits and the last visit details', async ({ page }) => {
          await page.goto(preview());
          await expectAuditTextFits(page.getByText(t.day.empty, { exact: true }));
          const last = appointments.at(-1)!;
          const path = base + '/appointments/' + last.id;
          await page.route(base + '/calendar?*', (r) =>
            r.fulfill({
              json: {
                from: date,
                to: date,
                location: salon,
                staff: [],
                blocks: [],
                timeOff: [],
                appointments,
              },
            }),
          );
          await page.route(path, (r) => r.fulfill({ json: last }));
          await page.route(path + '/photos', (r) => r.fulfill({ json: { items: [] } }));
          await page.route('**/v1/organizations/org/customers/' + last.customer.id, (r) =>
            r.fulfill({ json: { products: [] } }),
          );
          await page.route(path + '/reservations', (r) =>
            r.fulfill({ json: { reservations: [], toHandGrosze: 0 } }),
          );
          await page.route(path + '/products', (r) =>
            r.fulfill({ json: { sales: [], totalGrosze: 0, usedProductIds: [] } }),
          );
          await page.reload();
          const visits = page.getByRole('button', { name: /Aleksandra .* · Koloryzacja/ });
          await expect(visits).toHaveCount(500);
          await expectAuditTextFits(visits.first());
          const card = visits.last();
          await card.scrollIntoViewIfNeeded();
          await expect(card).toBeInViewport();
          await expect(card).toHaveAccessibleName(
            last.time + ' ' + last.customer.name + ' · ' + last.service.name,
          );
          await expectAuditTextFits(card);
          await card.click();
          await expect(page.getByRole('button', { name: t.visit.back, exact: true })).toBeVisible();
          await expectAuditTextFits(
            page.getByRole('button', {
              name: t.clients.card + ': ' + last.customer.name,
              exact: true,
            }),
          );
          await expectAuditTextFits(page.getByText(last.service.name, { exact: true }));
        });

        test('empty shop to 2000 products, no matches and the last product', async ({ page }) => {
          let inventory: typeof products = [];
          await page.route(base + '/products', (r) =>
            r.fulfill({ json: { products: inventory, sold30Days: [], reserved: [] } }),
          );
          const shop = page.getByRole('tab', { name: t.shop.open, exact: true });
          await page.goto(preview());
          await shop.click();
          await expectAuditTextFits(page.getByText(t.products.empty, { exact: true }));
          inventory = products;
          await page.reload();
          await shop.click();
          const row = (i: number) =>
            page.getByRole('button', { name: products[i]!.name, exact: true });
          await expectAuditTextFits(row(0));
          const search = page.getByRole('textbox', { name: t.products.search });
          await search.fill('missing');
          await expect(page.getByTestId('products-search-none')).toHaveText(t.products.searchNone);
          await search.fill('spłukiwania 1999');
          await expectAuditTextFits(row(1999));
          await row(1999).click();
          await expect(row(1999)).toHaveAttribute('aria-expanded', 'true');
          await row(1999).click();
          await search.fill('');
          await expect(row(0)).toBeVisible();
        });
      });
    }
