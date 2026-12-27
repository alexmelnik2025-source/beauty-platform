import { expect, test, type Page } from '@playwright/test';

async function cabinet(page: Page, screen = 'services') {
  await page.setViewportSize({ width: 320, height: 900 });
  const staff = [
    { id: 'a', displayName: 'Anna', active: true, userId: 'u', languages: ['pl'] },
    { id: 'b', displayName: 'Ola', active: true },
  ];
  const service = {
    id: 'cut',
    categoryId: 'hair' as string | null,
    name: 'Cut',
    priceGrosze: 5000,
    durationMinutes: 30,
    bufferMinutes: 0,
    active: true,
    staffIds: ['a'],
    version: 1,
  };
  const data: Record<string, unknown> = {
    refresh: { accessToken: 'test' },
    me: { user: { id: 'u', name: 'Anna' }, organizations: [{ id: 'org', name: 'Salon' }] },
    'service-categories': [{ id: 'hair', name: 'Hair', version: 1 }],
    loc: {
      id: 'loc',
      name: 'Salon',
      slug: 'salon',
      latitude: null,
      longitude: null,
      reminderDaysBefore: 3,
      reminderHoursBefore: 3,
    },
    locations: [{ id: 'loc', name: 'Salon', timeZone: 'Europe/Warsaw', currency: 'PLN' }],
    permissions: {
      me: {
        role: screen === 'schedule' ? 'staff' : 'owner',
        access: screen === 'schedule' ? 'specialist' : 'owner',
        permissions: { manageServices: true, manageSettings: true },
      },
    },
    'happy-hours': {
      rules: ['10:00', '11:00'].map((start, i) => ({
        id: String(i),
        start,
        end: '13:00',
        kind: 'hours',
        discountPercent: 20,
        weekdays: [1],
        staffIds: [],
        serviceIds: ['198'],
        lastMinuteHours: null,
      })),
    },
    'working-hours': {
      weekly: [],
      overrides: [{ date: '2026-12-26', intervals: [{ start: '09:00', end: '16:00' }] }],
    },
    staff,
    services: [
      service,
      ...Array.from({ length: 199 }, (_, i) => ({
        ...service,
        categoryId: null,
        active: i !== 198,
        id: String(i),
        name: 'Salon ' + i,
      })),
    ],
    'staff-prices': { prices: [], durations: [] },
  };
  const writes: { path: string; method: string; body: Record<string, unknown> }[] = [];
  let fail = true;
  await page.route('**/v1/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.split('/').pop()!;
    const method = req.method();
    if (method === 'GET' || path === 'refresh') return route.fulfill({ json: data[path] ?? [] });
    const body = req.postDataJSON() ?? {};
    writes.push({ path, method, body });
    if (method === 'DELETE' && path === 'hair') {
      data['service-categories'] = [];
      service.categoryId = null;
      return route.fulfill({ status: 204 });
    }
    if (path === 'happy-hours')
      return route.fulfill({
        json: { rules: body.rules.map((rule: object, i: number) => ({ ...rule, id: String(i) })) },
      });
    if (path === 'staff-durations' && fail) {
      fail = false;
      return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } });
    }
    if (method === 'PATCH' && body.version !== service.version)
      return route.fulfill({ status: 409, json: { error: { code: 'CONFLICT' } } });
    if (method === 'POST' || method === 'PATCH' || path === 'staff') {
      Object.assign(service, body, method === 'POST' ? { id: 'trim' } : {});
      service.version++;
      return route.fulfill({ json: service });
    }
    return route.fulfill({ json: body });
  });
  await page.goto('/pl/app/' + screen);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  if (screen === 'services') await expect(page.locator('.list-row')).toHaveCount(200);
  return writes;
}

for (const create of [false, true]) {
  test(
    'retry after duration failure for ' + (create ? 'new' : 'existing') + ' service',
    async ({ page }) => {
      const writes = await cabinet(page);
      if (create) {
        await page.getByRole('button', { name: '+ Dodaj usługę' }).click();
        await page.locator('#service-field-name').fill('Trim');
      } else {
        await page.getByText('Cut', { exact: true }).click();
        await page.getByText('Ola', { exact: true }).click();
      }
      const save = page.getByRole('dialog').getByRole('button', { name: 'Zapisz', exact: true });
      const price = page.locator('#service-field-priceGrosze');
      await price.fill('');
      await save.click();
      await expect(price).toHaveAttribute('aria-invalid', 'true');
      expect(writes).toHaveLength(0);
      await price.fill('12,34');
      await page.locator('.staff-price').first().fill('18,50');
      await page.locator('.staff-minutes').first().fill('45');
      await save.click();
      await expect(page.locator('#service-save-error')).toBeVisible();
      expect(writes[0]?.body.priceGrosze).toBe(1234);
      await price.fill('0');
      await page.locator('.staff-price').first().clear();
      await save.click();
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 3000 });
      expect(writes.filter((w) => w.method === 'POST')).toHaveLength(create ? 1 : 0);
      expect(writes.filter((w) => w.method === 'PATCH').at(-1)?.body.priceGrosze).toBe(0);
      expect(writes.filter((w) => w.path === 'staff-prices').at(-1)?.body.prices).toEqual([]);
      expect(writes.at(-1)?.body.durations).toEqual([{ staffId: 'a', durationMinutes: 45 }]);
    },
  );
}

test('invalid specialist amount cannot partially save a service', async ({ page }) => {
  const writes = await cabinet(page);
  await page.getByText('Cut', { exact: true }).click();
  const amount = page.locator('.staff-price');
  const minutes = page.locator('.staff-minutes');
  await minutes.fill('7');
  await page.getByRole('dialog').getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(minutes).toBeFocused({ timeout: 2000 });
  expect(writes).toHaveLength(0);
  await minutes.clear();
  await amount.fill('1e3');
  await page.getByRole('dialog').getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(amount).toBeFocused({ timeout: 2000 });
  expect(writes).toHaveLength(0);
});

test('late specialist defaults preserve typed prices and durations', async ({ page }) => {
  await cabinet(page);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/staff-prices', async (route) => {
    await pending;
    await route.fulfill({
      json: {
        prices: [{ serviceId: 'cut', staffId: 'a', priceGrosze: 4200 }],
        durations: [{ serviceId: 'cut', staffId: 'a', durationMinutes: 60 }],
      },
    });
  });
  await page.getByText('Cut', { exact: true }).click();
  await page.locator('.staff-price').fill('15');
  await page.locator('.staff-minutes').fill('25');
  const loaded = page.waitForResponse('**/staff-prices');
  release();
  await loaded;
  await page.getByRole('dialog').getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(page.locator('#service-save-error')).toBeVisible({ timeout: 3000 });
  await expect(page.locator('.staff-price')).toHaveValue('15', { timeout: 1000 });
  await expect(page.locator('.staff-minutes')).toHaveValue('25');
});

test('schedule does not mark unsaved languages as saved', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-25T23:15:00Z'));
  await cabinet(page, 'schedule');
  await expect(page.getByText('09:00–16:00')).toBeVisible();
  const section = page.locator('section').filter({ has: page.locator('#my-languages') });
  await section.getByText('UA', { exact: true }).click();
  await section.getByRole('button', { name: 'Zapisz' }).click();
  await expect(section.getByRole('status')).toBeVisible();
  await section.getByText('EN', { exact: true }).click();
  await expect(section.getByRole('status')).toBeHidden({ timeout: 1000 });
});

test('overlapping rules keep the hidden service and reject an overnight interval', async ({
  page,
}) => {
  const writes = await cabinet(page, 'happy-hours');
  const rows = page.locator('.list-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Salon 198');
  await rows.first().locator('button').first().click();
  const dialog = page.getByRole('dialog');
  const times = dialog.locator('input[type=time]');
  await times.first().fill('22:00');
  await times.last().fill('01:00');
  const save = dialog.getByRole('button', { name: 'Zapisz', exact: true });
  await save.click();
  await expect(page.locator('#hh-hours-error')).toBeVisible();
  expect(writes).toHaveLength(0);
  await times.first().fill('11:30');
  await times.last().fill('12:30');
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(writes[0]?.body.rules).toMatchObject([
    { start: '11:30', serviceIds: ['198'] },
    { start: '11:00', serviceIds: ['198'] },
  ]);
});

test('removing a category reloads the service without deleting it', async ({ page }) => {
  const writes = await cabinet(page);
  await page.getByRole('button', { name: 'Usuń kategorię' }).click();
  await expect(page.getByRole('heading', { name: 'Hair' })).toHaveCount(0);
  await expect(page.getByText('Cut', { exact: true })).toBeVisible();
  expect(writes).toMatchObject([{ method: 'DELETE', path: 'hair' }]);
});

test('online booking keeps an unsaved reminder when leaving the section', async ({ page }) => {
  const writes = await cabinet(page, 'online-booking?s=rebook');
  const days = page.locator('.settings-card select').first();
  await days.selectOption('5');
  await page.locator('.settings-back').click();
  await expect(page.locator('.unsaved-bar')).toBeVisible();
  await page.goBack();
  await expect(days).toHaveValue('5');
  expect(writes).toHaveLength(0);
});
