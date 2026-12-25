import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, fill, LOCALES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openDay } from './mobile-app';

const url = useAuditPreview();
const base = '**' + auditBase;
const service = {
  id: 's',
  name: 'Studio',
  categoryId: 'a',
  version: 1,
  staffIds: ['staff'],
  active: true,
  priceGrosze: 2500,
  durationMinutes: 30,
  bufferMinutes: 0,
  wishPhotos: false,
  sortOrder: 0,
  description: null,
  color: null,
};
const category = { id: 'a', name: 'Hair', sortOrder: 0, version: 1 };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
async function target(control: Locator) {
  await expectAuditTextFits(control);
  const box = await control.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.width).toBeGreaterThanOrEqual(44);
}

for (const locale of LOCALES)
  for (const width of [320, 390]) {
    const role = width === 320 ? 'manager' : 'owner';
    test.describe(role + ' ' + locale + ' ' + width, () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 820 } });
      const t = DICTIONARIES[locale],
        u = t.services;
      test('only retries missing data and reconciles a lost category response', async ({
        page,
      }) => {
        await installAuditSession(page, role);
        await openDay(page, () => page.goto(url()));
        const more = page.getByRole('tab', { name: t.navigation.more, exact: true });
        await more.click();
        const open = button(page, u.open);
        const size = () =>
          open
            .getByText(u.open, { exact: true })
            .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const normal = await size();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await size()).toBeCloseTo(normal * 1.3, 1);
        expect(await page.evaluate(() => innerWidth)).toBe(width);
        let reads = 0,
          staff = 0,
          rates = 0,
          categoryReads = 0,
          writes = 0;
        const categories = [category];
        await page.route(base + '/services', (r) => {
          reads++;
          return r.fulfill({ json: [service] });
        });
        await page.route(base + '/staff', (r) =>
          ++staff === 1 ? r.abort('failed') : r.fallback(),
        );
        await page.route(base + '/staff-prices', (r) =>
          ++rates === 1
            ? r.abort('failed')
            : r.fulfill({
                json: {
                  prices: [{ serviceId: 's', staffId: 'staff', priceGrosze: 3500 }],
                  durations: [],
                },
              }),
        );
        await page.route(base + '/service-categories', (r) => {
          if (r.request().method() === 'GET') {
            categoryReads++;
            return r.fulfill({ json: categories });
          }
          writes++;
          categories.push({ ...category, id: 'b', name: r.request().postDataJSON().name });
          return r.abort('connectionreset');
        });
        await open.click();
        const row = button(page, service.name);
        await target(row);
        await expect(row).toHaveAccessibleDescription(/25/);
        await row.click();
        const edit = button(page, u.edit + ': ' + service.name);
        await expect(edit).toBeDisabled();
        await expect(button(page, u.addService)).toBeDisabled();
        const refresh = button(page, t.day.refresh);
        await target(refresh);
        await expect(page.getByText(t.error.network, { exact: true })).toBeVisible();
        await refresh.click();
        await expect(edit).toBeEnabled();
        expect([reads, categoryReads, staff, rates]).toEqual([1, 1, 2, 2]);
        await target(edit);
        await edit.click();
        await expect(field(page, fill(u.ownPrice, { name: 'Anna', currency: 'PLN' }))).toHaveValue(
          /^35/,
        );
        await button(page, u.cancel).click();
        await button(page, t.navigation.serviceCategories + ' ▸').click();
        const name = field(page, u.newCategory);
        await name.fill(category.name);
        const add = button(page, u.addCategory);
        await target(add);
        await add.click();
        await expect(page.getByText(t.error.network, { exact: true })).toBeVisible();
        await expect(name).toHaveValue(category.name);
        await add.click();
        await expect(
          page.getByText(fill(u.categoryAdded, { name: category.name }), { exact: true }),
        ).toBeVisible();
        expect([writes, categoryReads]).toEqual([1, 2]);
      });
    });
  }

const t = DICTIONARIES.pl,
  u = t.services;
test.describe('catalog writes', () => {
  test.use({ locale: 'pl', isMobile: true, viewport: { width: 390, height: 820 } });
  test.beforeEach(async ({ page }) => {
    await installAuditSession(page, 'owner');
    await page.route(base + '/staff-prices', (r) =>
      r.fulfill({ json: { prices: [], durations: [] } }),
    );
    await page.route(base + '/services', (r) => r.fulfill({ json: [service] }));
    await page.route(base + '/service-categories', (r) => r.fulfill({ json: [category] }));
    await openDay(page, () => page.goto(url()));
    await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  });
  test('keeps a conflicting edit and confirms lost patch and delete responses', async ({
    page,
  }) => {
    let list = [service];
    const versions: number[] = [];
    let deletes = 0;
    await page.route(base + '/services', (r) => r.fulfill({ json: list }));
    await page.route(base + '/services/s', (r) => {
      if (r.request().method() === 'DELETE') {
        deletes++;
        list = [];
        return r.abort('failed');
      }
      const change = r.request().postDataJSON();
      versions.push(change.version);
      if (versions.length === 1) {
        list = [{ ...service, version: 2, priceGrosze: 5000 }];
        return r.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
      }
      list = [{ ...service, ...change, version: 3 }];
      return r.abort('failed');
    });
    await button(page, u.open).click();
    await button(page, service.name).click();
    await button(page, u.edit + ': ' + service.name).click();
    const price = field(page, fill(u.price, { currency: 'PLN' }));
    await price.fill('70');
    const save = button(page, u.save);
    await save.click();
    await expect(page.getByText(u.conflict, { exact: true })).toBeVisible();
    await expect(price).toHaveValue('70');
    await save.click();
    await expect(save).toHaveCount(0);
    expect(versions).toEqual([1, 2]);
    await expect(button(page, service.name)).toHaveAccessibleDescription(/70/);
    await button(page, u.remove + ': ' + service.name).click();
    await button(page, fill(u.removeConfirm, { name: service.name })).click();
    await expect(
      page.getByText(fill(u.removed, { name: service.name }), { exact: true }),
    ).toBeVisible();
    expect(deletes).toBe(1);
  });
  test('matches an inline category before retrying and clears the submitted editor', async ({
    page,
  }) => {
    const categories = [category];
    let posts = 0,
      patches = 0;
    await page.route(base + '/service-categories', (r) => {
      if (r.request().method() === 'GET') return r.fulfill({ json: categories });
      posts++;
      categories.push({ ...category, id: 'b', name: r.request().postDataJSON().name });
      return r.abort('failed');
    });
    await page.route(base + '/services/s', (r) => {
      patches++;
      expect(r.request().postDataJSON()).toEqual({ version: 1, categoryId: 'b' });
      return r.fulfill({ json: { ...service, version: 2, categoryId: 'b' } });
    });
    await button(page, u.open).click();
    await button(page, service.name).click();
    await button(page, u.edit + ': ' + service.name).click();
    await button(page, u.newCategory).click();
    const name = field(page, u.categoryNameLabel);
    await name.fill('Spa');
    const save = button(page, u.save);
    await save.click();
    await expect(page.getByText(t.error.network, { exact: true })).toBeVisible();
    await expect(name).toHaveValue('Spa');
    await save.click();
    await expect(save).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Spa', exact: true })).toBeVisible();
    expect([posts, patches]).toEqual([1, 1]);
  });

  test('confirms the category order independently and reconciles rename and removal', async ({
    page,
  }) => {
    let categories = [category, { ...category, id: 'b', name: 'Spa', sortOrder: 1 }];
    let reads = 0,
      orders = 0;
    await page.route(base + '/service-categories', (r) => r.fulfill({ json: categories }));
    await page.route(base + '/services', (r) =>
      ++reads === 2
        ? r.abort('failed')
        : r.fulfill({ json: [service, { ...service, id: 'b', categoryId: 'b', name: 'Bath' }] }),
    );
    await page.route(base + '/service-categories/order', (r) => {
      orders++;
      categories = categories.map((c) => ({ ...c, sortOrder: 1 - c.sortOrder }));
      return r.fulfill({ json: categories });
    });
    await page.route(base + '/service-categories/a', (r) => {
      categories =
        r.request().method() === 'DELETE'
          ? categories.filter((c) => c.id !== 'a')
          : categories.map((c) =>
              c.id === 'a' ? { ...c, name: r.request().postDataJSON().name, version: 2 } : c,
            );
      return r.abort('failed');
    });
    await button(page, u.open).click();
    await button(page, t.navigation.serviceCategories + ' ▸').click();
    const down = button(page, fill(u.categoryDown, { name: category.name }));
    await target(down);
    await down.click();
    await expect(page.getByText(u.orderSaved, { exact: true })).toBeVisible();
    await button(page, t.day.refresh).click();
    await expect(button(page, fill(u.categoryUp, { name: category.name }))).toBeEnabled();
    expect([orders, reads]).toEqual([1, 3]);
    await button(page, fill(u.categoryEdit, { name: category.name })).click();
    await field(page, u.categoryNameLabel).fill('Salon');
    await button(page, u.save).click();
    await button(page, fill(u.categoryEdit, { name: 'Salon' })).click();
    await button(page, u.categoryRemove).click();
    await expect(
      page.getByText(fill(u.categoryRemoved, { name: 'Salon' }), { exact: true }),
    ).toBeVisible();
  });

  test('retries only the unconfirmed duration after a lost price response', async ({ page }) => {
    const prices: object[] = [];
    const writes: string[] = [];
    await page.route(base + '/staff-prices', (r) => r.fulfill({ json: { prices, durations: [] } }));
    await page.route(base + '/services/s/staff-prices', (r) => {
      writes.push('price');
      prices.push({ ...r.request().postDataJSON().prices[0], serviceId: 's' });
      return r.abort('failed');
    });
    await page.route(base + '/services/s/staff-durations', (r) => {
      writes.push('duration');
      return r.fulfill({
        json: {
          prices,
          durations: [{ ...r.request().postDataJSON().durations[0], serviceId: 's' }],
        },
      });
    });
    await button(page, u.open).click();
    await button(page, service.name).click();
    await button(page, u.edit + ': ' + service.name).click();
    await field(page, fill(u.ownPrice, { name: 'Anna', currency: 'PLN' })).fill('40');
    await field(page, fill(u.ownDuration, { name: 'Anna' })).fill('45');
    const save = button(page, u.save);
    await save.click();
    await expect(page.getByText(t.error.network, { exact: true })).toBeVisible();
    await save.click();
    await expect(save).toHaveCount(0);
    expect(writes).toEqual(['price', 'duration']);
  });
});
