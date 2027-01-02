import { expect, test } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const base = '**' + auditBase;
const u = pl.services;

test.use({
  viewport: { width: 320, height: 820 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
});

test('recovers an inline category, sorts the catalog and removes the last category and service', async ({
  page,
}) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  const heading = (name: string) => page.getByRole('heading', { name, exact: true });
  const category = 'Pielęgnacja włosów po koloryzacji i kuracjach regenerujących';
  const name =
    'Regeneracja włosów po rozjaśnianiu z konsultacją, doborem kosmetyków i indywidualnym planem zabiegów';
  const renamed = 'Regeneracja i modelowanie';
  const original = 'Strzyżenie';
  let categories = [{ id: 'hair', name: 'Włosy', version: 1, sortOrder: 0 }];
  let services = [
    {
      id: 'cut',
      name: original,
      categoryId: 'hair' as string | null,
      version: 1,
      sortOrder: 0,
      staffIds: ['staff'],
      active: true,
      priceGrosze: 5000,
      durationMinutes: 30,
      bufferMinutes: 0,
    },
  ];
  const writes: string[] = [];
  await installAuditSession(page, 'owner');
  await page.route(base + '/staff-prices', (r) =>
    r.fulfill({ json: { prices: [], durations: [] } }),
  );
  await page.route(base + '/service-categories', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: categories });
    expect(r.request().method()).toBe('POST');
    writes.push('category');
    categories.push({
      id: 'care',
      name: r.request().postDataJSON().name,
      version: 1,
      sortOrder: 1,
    });
    // The server committed the category before the connection dropped.
    return r.abort('connectionreset');
  });
  await page.route(base + '/services', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: services });
    expect(r.request().method()).toBe('POST');
    writes.push('service');
    const created = { ...r.request().postDataJSON(), id: 'mask', version: 1, sortOrder: 1 };
    services.push(created);
    return r.fulfill({ status: 201, json: created });
  });
  let orderAttempts = 0;
  await page.route(base + '/service-categories/order', (r) => {
    const ids: string[] = r.request().postDataJSON().categoryIds;
    expect(ids).toEqual(['care', 'hair']);
    if (++orderAttempts === 1)
      return r.fulfill({
        status: 401,
        json: { error: { code: 'UNAUTHORIZED', message: 'Expired' } },
      });
    categories = categories.map((c) => ({ ...c, sortOrder: ids.indexOf(c.id) }));
    return r.fulfill({ json: categories });
  });
  await page.route(base + '/services/order', (r) => {
    const ids: string[] = r.request().postDataJSON().serviceIds;
    expect(ids).toEqual(['mask', 'cut']);
    services = services.map((s) => ({ ...s, sortOrder: ids.indexOf(s.id) }));
    return r.fulfill({ json: services });
  });
  const versions: number[] = [];
  for (const id of ['care', 'hair']) {
    await page.route(base + '/service-categories/' + id, (r) => {
      if (r.request().method() === 'PATCH') {
        const data = r.request().postDataJSON();
        expect(id).toBe('care');
        versions.push(data.version);
        const current = categories.find((c) => c.id === id)!;
        if (current.version === 1) {
          current.version++;
          current.name = 'Zabiegi';
          return r.fulfill({
            status: 409,
            json: { error: { code: 'VERSION_CONFLICT', message: 'Changed' } },
          });
        }
        expect(data).toEqual({ name: 'Kuracje', version: current.version });
        const updated = { ...current, ...data, version: current.version + 1 };
        categories = categories.map((c) => (c.id === id ? updated : c));
        return r.fulfill({ json: updated });
      }
      expect(r.request().method()).toBe('DELETE');
      categories = categories.filter((c) => c.id !== id);
      services = services.map((s) => (s.categoryId === id ? { ...s, categoryId: null } : s));
      return r.fulfill({ status: 204 });
    });
  }
  let lastAttempts = 0;
  for (const id of ['cut', 'mask']) {
    await page.route(base + '/services/' + id, (r) => {
      if (r.request().method() === 'PATCH') {
        const data = r.request().postDataJSON();
        expect(data).toMatchObject({ name: renamed, version: 1 });
        const updated = { ...services.find((s) => s.id === id), ...data, version: 2 };
        services = services.map((s) => (s.id === id ? updated : s));
        return r.fulfill({ json: updated });
      }
      expect(r.request().method()).toBe('DELETE');
      if (id === 'mask' && ++lastAttempts === 1)
        return r.fulfill({
          status: 500,
          json: { error: { code: 'INTERNAL_ERROR', message: 'Failed' } },
        });
      services = services.filter((s) => s.id !== id);
      return r.fulfill({ status: 204 });
    });
  }

  await page.goto(preview());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  await button(u.open).click();
  await scaleAuditText(page, heading(u.title));
  await button(u.addService).click();
  await field(u.name).fill(name);
  await button(u.newCategory).click();
  await field(u.categoryNameLabel).fill(category);
  await field(fill(u.price, { currency: 'zł' })).fill('89,50');
  await field(u.duration).fill('45');
  await button(u.save).click();
  await expect(page.getByTestId('offline-banner')).toBeVisible();
  await expect(field(u.categoryNameLabel)).toHaveValue(category);
  await expect(field(u.name)).toHaveValue(name);
  await button(u.save).dblclick();
  await expect(button(name)).toHaveAccessibleDescription(/45 min.*89,50/);
  expect(writes).toEqual(['category', 'service']);
  expect(services[1]).toMatchObject({ categoryId: 'care', priceGrosze: 8950 });
  await expectAuditTextFits(button(name));
  await expectAuditTextFits(heading(category));

  await button(pl.navigation.serviceCategories + ' ▸').click();
  await button(fill(u.categoryUp, { name: category })).click();
  await expect(page.getByText(u.orderSaved, { exact: true })).toBeVisible();
  expect(orderAttempts).toBe(2);
  await expect(button(fill(u.categoryDown, { name: category }))).toBeEnabled();
  await button(fill(u.categoryEdit, { name: category })).click();
  await field(u.categoryNameLabel).fill('Kuracje');
  await button(u.save).click();
  await expect(page.getByText(u.conflict, { exact: true })).toBeVisible();
  await expect(heading('Zabiegi')).toBeVisible();
  await expect(field(u.categoryNameLabel)).toHaveValue('Kuracje');
  await button(u.save).click();
  await expect(heading('Kuracje')).toBeVisible();
  expect(versions).toEqual([1, 2]);
  await button(name).click();
  await button(u.edit + ': ' + name).click();
  await field(u.name).fill(renamed);
  await button(u.save).click();
  await expect(button(renamed)).toHaveAccessibleDescription(/45 min.*89,50/);

  for (const group of ['Włosy', 'Kuracje']) {
    await button(fill(u.categoryEdit, { name: group })).click();
    await expect(page.getByText(fill(u.categoryRemoveHint, { count: '1' }))).toBeVisible();
    await button(u.categoryRemove).click();
    await expect(heading(group)).toHaveCount(0);
    await expect(heading(u.other)).toBeVisible();
    await expect(button(original)).toBeVisible();
    await expect(button(renamed)).toBeVisible();
  }
  await button(original).click();
  await button(fill(u.down, { name: original })).click();
  await expect(page.getByText(u.orderSaved, { exact: true })).toBeVisible();
  await expect(button(fill(u.up, { name: original }))).toBeEnabled();
  await button(u.remove + ': ' + original).click();
  await button(fill(u.removeConfirm, { name: original })).click();
  await expect(button(original)).toHaveCount(0);
  await button(renamed).click();
  await button(u.remove + ': ' + renamed).click();
  const confirm = button(fill(u.removeConfirm, { name: renamed }));
  await confirm.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(button(renamed)).toBeVisible();
  await confirm.click();
  await expect(page.getByText(u.none, { exact: true })).toBeVisible();
  await expect(button(renamed)).toHaveCount(0);
  await expect(heading(u.other)).toHaveCount(0);
  expect(lastAttempts).toBe(2);
  expect(services).toEqual([]);
  expect(categories).toEqual([]);
});
