import { expect, test, type Page } from '@playwright/test';
import type { Service } from '../../mobile-business/src/services';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, locale: 'pl-PL', isMobile: true });
const u = pl.services;
const base = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.route(base + '/service-categories', (route) => route.fulfill({ json: [] }));
  await page.route(base + '/staff-prices', (route) =>
    route.fulfill({ json: { prices: [], durations: [] } }),
  );
});

function service(i: number): Service {
  return {
    id: 'service-' + i,
    locationId: 'loc',
    name: 'Konsultacja ' + i,
    description: null,
    active: true,
    categoryId: null,
    staffIds: ['staff'],
    sortOrder: i,
    version: 1,
    priceGrosze: 10000 + i,
    durationMinutes: 30,
    bufferMinutes: 0,
    color: null,
    wishPhotos: false,
    createdAt: '2026-12-03T08:00:00Z',
    updatedAt: '2026-12-03T08:00:00Z',
  };
}

async function open(page: Page) {
  await page.goto(app.url);
  await openBusinessMenu(page, u.open);
  await scaleAuditText(page, page.getByRole('heading', { name: u.title, exact: true }));
}

test('editing one of 500 services leaves the other prices alone', async ({ page }) => {
  const catalog = Array.from({ length: 500 }, (_, i) => service(i));
  let reads = 0;
  await page.route(base + '/services', (route) => {
    reads++;
    return route.fulfill({ json: catalog });
  });
  await open(page);
  const target = catalog[0]!;
  // The list keeps only a window mounted. Check every name as each window appears.
  const names = await page.evaluate(
    async (expected) => {
      const seen: string[] = [];
      const start = performance.now();
      while (seen.length < expected.length && performance.now() - start < 40000) {
        const rows = document.querySelectorAll<HTMLElement>(
          '[role="button"][aria-label^="Konsultacja "]',
        );
        let last: HTMLElement | undefined;
        for (const row of rows) {
          const name = row.getAttribute('aria-label')!;
          if (name !== expected[seen.length]) continue;
          seen.push(name);
          last = row;
        }
        last?.scrollIntoView({ block: 'center' });
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      return seen;
    },
    catalog.map((item) => item.name),
  );
  expect(names).toEqual(catalog.map((item) => item.name));
  const row = button(page, target.name);
  await row.click();
  await button(page, u.edit + ': ' + target.name).click();
  const description = field(page, u.description);
  await description.focus();
  // Let the list finish mounting the window around the open form before measuring typing.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const observer = new MutationObserver(settle);
        let timer: number;
        function settle() {
          clearTimeout(timer);
          timer = window.setTimeout(() => {
            observer.disconnect();
            resolve();
          }, 200);
        }
        observer.observe(document.body, { subtree: true, childList: true });
        settle();
      }),
  );
  const before = reads;
  // Each service has a distinct price. Count formatting on the actual row render path.
  const formats = await page.evaluateHandle(() => {
    const amounts: number[] = [];
    const prototype = Intl.NumberFormat.prototype;
    const format = Object.getOwnPropertyDescriptor(prototype, 'format')!;
    Object.defineProperty(prototype, 'format', {
      ...format,
      get() {
        const original = format.get!.call(this);
        return (amount: number) => {
          amounts.push(amount);
          return original(amount);
        };
      },
    });
    return amounts;
  });
  await description.pressSequentially('abcd');
  await expect(description).toHaveValue('abcd');
  const counts = await formats.evaluate((amounts) => ({
    total: amounts.length,
    other: amounts.filter((amount) => amount !== 100).length,
  }));
  await test
    .info()
    .attach('price-formats', { body: JSON.stringify(counts), contentType: 'application/json' });
  expect(counts.other).toBe(0);
  const search = field(page, pl.navigation.searchServices);
  await search.fill('499');
  await expect(row).toBeVisible();
  await expect(button(page, catalog[499]!.name)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Konsultacja \d+$/ })).toHaveCount(2);
  expect(reads).toBe(before);
});

test('retry keeps the draft after the price is saved and the staff update fails', async ({
  page,
}) => {
  let item = { ...service(0), name: 'Długa konsultacja przed koloryzacją i pielęgnacją' };
  const writes: unknown[] = [];
  let staffAttempts = 0;
  await page.route(base + '/services', (route) => route.fulfill({ json: [item] }));
  await page.route(base + '/services/' + item.id, (route) => {
    const change = route.request().postDataJSON();
    writes.push(change);
    if (change.version !== item.version)
      return route.fulfill({ status: 409, json: { code: 'VERSION_CONFLICT' } });
    item = { ...item, ...change, version: item.version + 1 };
    return route.fulfill({ json: item });
  });
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(base + '/services/' + item.id + '/staff', async (route) => {
    staffAttempts++;
    if (staffAttempts === 1) return route.abort('failed');
    await pending;
    item = { ...item, staffIds: route.request().postDataJSON().staffIds };
    return route.fulfill({ json: item });
  });
  await open(page);
  const row = button(page, item.name);
  await expectAuditTextFits(row);
  await row.click();
  await button(page, u.edit + ': ' + item.name).click();
  const price = field(page, fill(u.price, { currency: 'PLN' }));
  const duration = field(page, u.duration);
  const save = button(page, u.save);
  await price.fill('');
  await duration.fill('17');
  await save.click();
  await expect(price).toHaveAccessibleDescription('! ' + u.problem.price);
  await price.fill('0,05');
  await save.click();
  await expect(duration).toHaveAccessibleDescription('! ' + u.problem.duration);
  await expectAuditTextFits(page.getByRole('alert'));
  expect(writes).toEqual([]);
  await duration.fill('20');
  const staff = page.getByRole('checkbox', { name: 'Anna', exact: true });
  await staff.click();
  await save.click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(price).toHaveValue('0,05');
  await expect(duration).toHaveValue('20');
  await expect(staff).not.toBeChecked();
  try {
    await save.dblclick();
    await expect(save).toBeDisabled();
    await expect.poll(() => staffAttempts).toBe(2);
  } finally {
    release();
  }
  await expect(row).toHaveAccessibleDescription(/20 min.*0,05.*Nikt jej nie wykonuje/);
  await expect(save).toHaveCount(0);
  expect(writes).toEqual([{ version: 1, priceGrosze: 5, durationMinutes: 20 }]);
  expect(staffAttempts).toBe(2);
});

test('an empty price list can be retried and a free service stays visible after clearing search', async ({
  page,
}) => {
  let fail = true;
  const catalog: Service[] = [];
  await page.route(base + '/services', (route) => {
    if (route.request().method() === 'POST') {
      const item = { ...service(1), ...route.request().postDataJSON() };
      catalog.push(item);
      return route.fulfill({ status: 201, json: item });
    }
    return route.fulfill({ json: catalog });
  });
  await page.route(base + '/service-categories', (route) => {
    if (fail) return route.abort('failed');
    return route.fulfill({ json: [] });
  });
  await open(page);
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  fail = false;
  await page.getByRole('button', { name: pl.offline.retry, exact: true }).click();
  await expectAuditTextFits(page.getByRole('status').filter({ hasText: u.none }));
  await button(page, u.addService).click();
  await field(page, u.name).fill('Porada');
  await field(page, fill(u.price, { currency: 'PLN' })).fill('0');
  await button(page, u.save).click();
  const row = button(page, 'Porada');
  await expect(row).toHaveAccessibleDescription(/30 min.*0,00/);
  const search = field(page, pl.navigation.searchServices);
  await expect(button(page, pl.navigation.active)).toHaveCount(0);
  for (const control of [row, search]) {
    const box = await control.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await search.fill('brak');
  await expectAuditTextFits(page.getByRole('status').filter({ hasText: pl.navigation.noServices }));
  await search.fill('');
  await expect(row).toBeVisible();
  expect(catalog.map((s) => s.priceGrosze)).toEqual([0]);
});
