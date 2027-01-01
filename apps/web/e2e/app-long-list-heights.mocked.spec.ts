import { expect, test, type Locator, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { fill } from '../../mobile-business/src/i18n';
import { importWords } from '../../mobile-business/src/screens/importWords';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';
import { openImport } from './product-import';
import { openShopSettings } from './shop-screens';

/**
 * A list draws a part of its rows. When the edge of that part fell between two rows, no row was
 * found there and the whole list was drawn at once. Every height of the screen must stay cheap.
 */
const url = useAuditPreview();
const base = '**' + auditBase;
const width = 390;
const height = 640;
test.use({ locale: 'pl', viewport: { width, height }, isMobile: true, hasTouch: true });

const TOTAL = 300;
const numbered = <T>(make: (id: string, name: string) => T) =>
  Array.from({ length: TOTAL }, (_, i) => make('id-' + i, 'Wiersz ' + String(i + 1)));
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });

/** The rows drawn while the screen grows by one row, in steps of 4 px. */
async function expectPartOfList(page: Page, rows: Locator, total: number) {
  await expect(rows.first()).toBeVisible();
  const [first, second] = [(await rows.nth(0).boundingBox())!, (await rows.nth(1).boundingBox())!];
  const pitch = second.y - first.y;
  const counts: Record<number, number> = {};
  for (let extra = 0; extra <= pitch + 4; extra += 4) {
    await page.setViewportSize({ width, height: height + extra });
    // The list follows its new size in batches, 50 ms apart: wait for the last one.
    let count = 0;
    for (let quiet = 0; quiet < 5;) {
      await page.waitForTimeout(80);
      const now = await rows.count();
      quiet = now === count ? quiet + 1 : 0;
      count = now;
    }
    counts[height + extra] = count;
  }
  const drawn = Object.values(counts).sort((a, b) => a - b);
  const most = drawn.at(-1)!;
  const usual = drawn[Math.floor(drawn.length / 2)]!;
  // A screen higher by one row needs a few rows more, never the whole list.
  expect(most, JSON.stringify(counts)).toBeLessThan(usual * 1.5);
  expect(most, JSON.stringify(counts)).toBeLessThan(total);
}

test('clients', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const customers = '**/v1/organizations/org/customers';
  await page.route(customers + '/**', (route) => route.fulfill({ status: 404, json: {} }));
  await page.route(customers + '?*', (route) =>
    route.fulfill({ json: numbered((id, name) => ({ id, name, version: 1, tags: [] })) }),
  );
  await page.goto(url());
  await page.getByRole('tab', { name: pl.clients.open, exact: true }).click();
  await expectPartOfList(page, button(page, /: Wiersz \d+$/), TOTAL);
});

test('services and specialists of a new visit', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const staff = numbered((id, displayName) => ({
    id,
    displayName,
    active: true,
    serviceIds: ['id-0'],
    sortOrder: 0,
  }));
  await page.route(base + '/staff', (route) => route.fulfill({ json: staff }));
  await page.route(base + '/services', (route) =>
    route.fulfill({
      json: numbered((id, name) => ({
        id,
        name,
        active: true,
        durationMinutes: 30,
        priceGrosze: 9000,
        staffIds: staff.map((person) => person.id),
        sortOrder: 0,
      })),
    }),
  );
  await page.goto(url());
  await button(page, pl.day.actions).click();
  await button(page, pl.newVisit.title).click();
  const rows = button(page, /^Wiersz \d+/);
  await expectPartOfList(page, rows, TOTAL);
  await page.setViewportSize({ width, height });
  await rows.first().click();
  await expect(page.getByText(pl.newVisit.staff, { exact: true })).toBeVisible();
  await expectPartOfList(page, rows, TOTAL);
});

test('clients marked by the guard', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const guard = base + '/cancellation-guard';
  await page.route(guard, (route) =>
    route.fulfill({
      json: {
        enabled: true,
        maxChanges: 2,
        windowHours: 36,
        lateCancelMinutes: null,
        maxNoShows: 1,
        action: 'approval',
        version: 4,
      },
    }),
  );
  await page.route(guard + '/clients', (route) =>
    route.fulfill({
      json: {
        currency: 'PLN',
        items: numbered((customerId, name) => ({
          customerId,
          name,
          reasons: ['no_shows'],
          changes: 0,
          lateCancellations: 0,
          noShows: 2,
          noShowAmountGrosze: 0,
        })),
      },
    }),
  );
  await page.goto(url());
  await openBusinessMenu(page, pl.guard.open);
  await expectPartOfList(page, page.getByText(/^Wiersz \d+$/), TOTAL);
});

test('products skipped by an import', async ({ page }) => {
  const w = importWords.pl;
  await installAuditSession(page, 'owner');
  const root = base + '/shop/integrations/base';
  await page.route(root, (route) =>
    route.fulfill({
      json: { connected: true, tokenReadable: true, inventoryId: '1', importedProducts: 0 },
    }),
  );
  await page.route(root + '/products?*', (route) =>
    route.fulfill({
      json: {
        page: 1,
        hasMore: false,
        products: numbered((externalId, name) => ({ externalId, name, priceGrosze: 1, stock: 1 })),
      },
    }),
  );
  await page.route(root + '/import', (route) => {
    const { items } = route.request().postDataJSON() as { items: { externalId: string }[] };
    return route.fulfill({
      json: {
        created: 0,
        updated: 0,
        skipped: items.map(({ externalId }) => ({ externalId, reason: 'NO_PRICE' })),
      },
    });
  });
  await page.goto(url());
  await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
  await openShopSettings(page);
  await openImport(page, 'pl');
  await button(page, w.next).click();
  await button(page, fill(w.submit, { n: String(TOTAL) })).click();
  await expect(page.getByText(w.skipped + ' · ' + TOTAL)).toBeVisible();
  await expectPartOfList(page, page.getByText(/^Wiersz \d+ · /), TOTAL);
});
