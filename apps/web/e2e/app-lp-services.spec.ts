import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import type { Service } from '../../mobile-business/src/services';
import type { StaffPrices } from '../../mobile-business/src/api';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

const pl = DICTIONARIES.pl;
const u = pl.services;
const base = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const source: Service = {
  id: 'source',
  locationId: 'loc',
  name: 'Konsultacja',
  description: null,
  active: true,
  categoryId: 'hair',
  staffIds: ['staff'],
  sortOrder: 0,
  version: 1,
  priceGrosze: 2500,
  durationMinutes: 30,
  bufferMinutes: 0,
  color: null,
  wishPhotos: false,
  createdAt: '2026-12-05T00:00:00Z',
  updatedAt: '2026-12-05T00:00:00Z',
};
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.route(base + '/service-categories', (r) =>
    r.fulfill({ json: [{ id: 'hair', name: 'Włosy', version: 1, sortOrder: 0 }] }),
  );
  await page.route(base + '/staff-prices', (r) =>
    r.fulfill({ json: { prices: [], durations: [] } }),
  );
});
async function open(page: Page, t = pl) {
  await page.goto(app.url);
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(page, t.services.open).click();
  await expect(page.getByRole('heading', { name: t.services.title, exact: true })).toBeVisible();
}

for (const width of [320, 1280]) {
  test.describe('Polish catalog at ' + width, () => {
    test.use({ viewport: { width, height: 820 }, isMobile: true, locale: 'pl-PL' });
    test('creates, reorders and hides a service', async ({ page }) => {
      let catalog: Service[] = [source];
      let attempts = 0;
      const orders: string[][] = [];
      const name = 'Długa konsultacja przed koloryzacją i pielęgnacją włosów';
      await page.route(base + '/services', (r) => {
        if (r.request().method() === 'POST') {
          attempts++;
          if (attempts === 1) return r.abort('failed');
          const item = { ...source, ...r.request().postDataJSON(), id: 'new', sortOrder: 1 };
          catalog.push(item);
          return r.fulfill({ status: 201, json: item });
        }
        return r.fulfill({ json: catalog });
      });
      await page.route(base + '/services/order', (r) => {
        const ids: string[] = r.request().postDataJSON().serviceIds;
        orders.push(ids);
        catalog = catalog.map((s) => ({ ...s, sortOrder: ids.indexOf(s.id) }));
        return r.fulfill({ json: catalog });
      });
      await page.route(base + '/services/new', (r) => {
        const item = { ...catalog.find((s) => s.id === 'new')!, ...r.request().postDataJSON() };
        catalog = catalog.map((s) => (s.id === 'new' ? item : s));
        return r.fulfill({ json: item });
      });
      await page.route(base + '/services/new/staff', (r) => {
        const item = catalog.find((s) => s.id === 'new')!;
        item.staffIds = r.request().postDataJSON().staffIds;
        return r.fulfill({ json: item });
      });
      await open(page);
      const heading = page.getByRole('heading', { name: u.title, exact: true });
      const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const before = await size();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await size()).toBeCloseTo(before * 1.3, 1);

      await button(page, u.addService).click();
      await field(page, u.name).fill(name);
      const price = field(page, fill(u.price, { currency: 'PLN' }));
      const duration = field(page, u.duration);
      const save = button(page, u.save);
      await save.click();
      await expect(price).toHaveAccessibleDescription('! ' + u.problem.price);
      await price.fill('0');
      for (const value of ['', '0', '5,5']) {
        await duration.fill(value);
        await save.click();
        await expect(duration).toHaveAccessibleDescription('! ' + u.problem.duration);
      }
      expect(attempts).toBe(0);
      await duration.fill('45');
      await button(page, pl.navigation.more + ' ▸').click();
      await page.getByRole('radio', { name: 'Włosy', exact: true }).click();
      await expect(page.getByRole('checkbox', { name: 'Anna', exact: true })).toBeChecked();
      await save.click();
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        pl.offline.title,
      );
      await expect(field(page, u.name)).toHaveValue(name);
      await expect(price).toHaveValue('0');
      await save.dblclick();
      const row = button(page, name);
      await expect(row).toHaveAccessibleDescription(/45 min.*0,00/);
      expect(attempts).toBe(2);
      expect(catalog[1]).toMatchObject({ categoryId: 'hair', staffIds: ['staff'], priceGrosze: 0 });
      await expectAuditTextFits(row);
      const box = await row.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
      await row.click();
      await button(page, fill(u.up, { name })).click();
      await expect(page.getByText(u.orderSaved, { exact: true })).toBeVisible();
      expect(orders).toEqual([['new', 'source']]);
      await button(page, u.edit + ': ' + name).click();
      await price.fill('12,35');
      await page.getByRole('checkbox', { name: 'Anna', exact: true }).click();
      await page.getByRole('checkbox', { name: u.active, exact: true }).click();
      await save.click();
      await expect(row).toHaveAccessibleDescription(/45 min.*12,35.*Niedostępna online/);
      expect(catalog.find((s) => s.id === 'new')?.staffIds).toEqual([]);
      await button(page, pl.navigation.active).click();
      await expect(row).toHaveCount(0);
      await expect(button(page, source.name)).toBeVisible();
    });
  });
}

test('moves a category past the next visible group while retaining empty categories', async ({
  page,
}) => {
  let categories = ['Włosy', 'Pusta', 'Broda'].map((name, sortOrder) => ({
    id: String(sortOrder),
    name,
    sortOrder,
    version: 1,
  }));
  const orders: string[][] = [];
  await page.route(base + '/services', (r) =>
    r.fulfill({
      json: [
        { ...source, categoryId: '0' },
        { ...source, id: 'beard', name: 'Trymowanie', categoryId: '2' },
      ],
    }),
  );
  await page.route(base + '/service-categories', (r) => r.fulfill({ json: categories }));
  await page.route(base + '/service-categories/order', (r) => {
    const ids: string[] = r.request().postDataJSON().categoryIds;
    orders.push(ids);
    categories = categories.map((c) => ({ ...c, sortOrder: ids.indexOf(c.id) }));
    return r.fulfill({ json: categories });
  });
  await open(page);
  await button(page, pl.navigation.serviceCategories + ' ▸').click();
  await button(page, fill(u.categoryDown, { name: 'Włosy' })).click();
  await expect(
    page.getByRole('heading', { level: 2 }).filter({ hasText: /^(Włosy|Broda)$/ }),
  ).toHaveText(['Broda', 'Włosy']);
  expect(orders).toEqual([['2', '1', '0']]);
});

test('shows an empty catalog and its add action after retrying a failed read', async ({ page }) => {
  let failed = true;
  await page.route(base + '/service-categories', (r) =>
    failed ? r.abort('failed') : r.fulfill({ json: [] }),
  );
  await open(page);
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  failed = false;
  await page.getByRole('button', { name: pl.offline.retry, exact: true }).click();
  await expect(page.getByText(u.none, { exact: true })).toBeVisible();
  await expect(button(page, u.addService)).toBeEnabled();
});

test('retries a partially created copy without creating another service or resending its price', async ({
  page,
}) => {
  const catalog = [source];
  const rates: StaffPrices = {
    prices: [{ serviceId: 'source', staffId: 'staff', priceGrosze: 0 }],
    durations: [{ serviceId: 'source', staffId: 'staff', durationMinutes: 45 }],
  };
  let prices = 0,
    durations = 0;
  await page.route(base + '/staff-prices', (r) => r.fulfill({ json: rates }));
  await page.route(base + '/services', (r) => {
    if (r.request().method() === 'POST') {
      const copy = { ...source, ...r.request().postDataJSON(), id: 'copy' };
      catalog.push(copy);
      return r.fulfill({ status: 201, json: copy });
    }
    return r.fulfill({ json: catalog });
  });
  await page.route(base + '/services/copy/staff-prices', (r) => {
    prices++;
    rates.prices.push({ ...r.request().postDataJSON().prices[0], serviceId: 'copy' });
    return r.fulfill({ json: rates });
  });
  await page.route(base + '/services/copy/staff-durations', (r) => {
    if (++durations === 1) return r.abort('failed');
    rates.durations.push({ ...r.request().postDataJSON().durations[0], serviceId: 'copy' });
    return r.fulfill({ json: rates });
  });
  await open(page);
  await button(page, source.name).click();
  await button(page, u.duplicate + ': ' + source.name).click();
  await button(page, u.save).click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(field(page, fill(u.ownDuration, { name: 'Anna' }))).toHaveValue('45');
  await button(page, u.save).click();
  await expect(button(page, u.save)).toHaveCount(0);
  expect(catalog).toHaveLength(2);
  expect([prices, durations]).toEqual([1, 2]);
  expect(rates.durations[1]).toEqual({ serviceId: 'copy', staffId: 'staff', durationMinutes: 45 });
});

for (const locale of ['en', 'uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test('renders translated service fields and validation', async ({ page }) => {
      const t = DICTIONARIES[locale];
      await open(page, t);
      await expect(page.getByText(t.services.none, { exact: true })).toBeVisible();
      await button(page, t.services.addService).click();
      await button(page, t.services.save).click();
      await expect(field(page, t.services.name)).toHaveAccessibleDescription(
        '! ' + t.services.problem.name,
      );
      await expect(page.locator('body')).not.toContainText(/\b(?:services|navigation)\.[a-zA-Z]+/);
    });
  });
}
