import { expect, test } from '@playwright/test';
const visit = {
  id: 'visit',
  status: 'confirmed',
  date: '2027-01-12',
  time: '10:35',
  start: '2027-01-12T09:35:00.000Z',
  end: '2027-01-12T10:55:00.000Z',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  service: { id: 's', name: 'Włosy i broda', durationMinutes: 80, priceGrosze: 20000 },
  staff: { id: 'ola', displayName: 'Ola' },
  salon: {
    slug: 'studio',
    name: 'Studio',
    addressLine: 'Prosta 1',
    city: 'Warszawa',
    postalCode: '00-001',
    phone: null,
  },
  changeableUntil: '2027-01-12T07:35:00.000Z',
  canChange: true,
  awaitingApproval: false,
  wishes: { mood: null, drink: null, note: null },
  wishQuestions: { mood: false, note: false, drinks: [] },
  canChangeWishes: false,
  coupons: [],
  discountGrosze: 4000,
};
const slot = { date: visit.date, time: '12:00', start: '2027-01-12T11:00:00.000Z' };
const path = '**/v1/public/appointments/c41';
const availability = '**/studio/availability*';

test.beforeEach(async ({ page }) => {
  await page.route(path + '/**', (route) =>
    route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } }),
  );
  await page.route(path, (route) => route.fulfill({ json: visit }));
  await page.route(availability, (route) => route.fulfill({ json: { slots: [slot] } }));
});

for (const action of ['cancel', 'move']) {
  test(action + ' retries a lost reply with the same key', async ({ page }) => {
    const keys: string[] = [];
    await page.route(path + (action === 'move' ? '/reschedule' : '/cancel'), (route) => {
      keys.push(route.request().headers()['idempotency-key']!);
      if (keys.length === 1) return route.abort();
      return route.fulfill({
        json:
          action === 'move'
            ? { ...visit, ...slot }
            : { ...visit, status: 'cancelled', canChange: false },
      });
    });
    await page.goto('/pl/m/c41?action=' + action);
    if (action === 'move') await page.getByText(slot.time, { exact: true }).click();
    else await page.locator('textarea').fill('Plans changed');
    const submit = page.getByRole('button', {
      name: action === 'move' ? 'Tak, przenieś' : 'Tak, odwołaj',
    });
    await submit.click();
    await expect(page.locator('#manage-' + action + '-error')).toBeVisible();
    await submit.click();
    await expect(submit).toBeHidden();
    expect(keys[0]).toBeTruthy();
    expect(keys).toEqual([keys[0], keys[0]]);
  });
}

test('a sold-out last product still explains the failed reservation', async ({ page }) => {
  let sold = false;
  await page.route(path + '/products', (route) => {
    if (route.request().method() === 'POST') {
      sold = true;
      return route.fulfill({ status: 409, json: { error: { code: 'OUT_OF_STOCK' } } });
    }
    return route.fulfill({
      json: {
        canChange: true,
        currency: 'PLN',
        reservations: [],
        available: sold ? [] : [{ id: 'p', name: 'Gel', priceGrosze: 1000, available: true }],
      },
    });
  });
  await page.goto('/pl/m/c41');
  await page.getByTestId('visit-products').locator('button[aria-expanded]').click();
  await page.getByRole('button', { name: /Gel/ }).click();
  await expect(page.getByRole('button', { name: /Gel/ })).toHaveCount(0);
  await expect(page.locator('#visit-products-error')).toBeVisible();
});

test('a temporary outage on a valid link allows retry', async ({ page }) => {
  await page.route(path, (route) => route.abort(), { times: 1 });
  await page.goto('/pl/m/c41');
  const retry = page.getByRole('button', { name: /pon[oó]w|spróbuj/i });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(page.getByRole('heading', { name: 'Studio' })).toBeVisible();
});

test('an earlier availability response cannot replace a reopened panel', async ({ page }) => {
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    availability,
    async (route) => {
      await delayed;
      await route.fulfill({
        json: { slots: [{ ...slot, time: '09:00', start: '2027-01-12T08:00:00.000Z' }] },
      });
    },
    { times: 1 },
  );
  const first = page.waitForRequest(availability);
  await page.goto('/pl/m/c41?action=move');
  await first;
  await page.locator('section .link-btn').click();
  await page.getByRole('button', { name: 'Zmień termin' }).click();
  await page.getByText(slot.time, { exact: true }).click();
  const response = page.waitForResponse(availability);
  release();
  await (await response).finished();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Nie', exact: true }).click();
  await expect(page.locator('.times')).toHaveText(slot.time);
});

test('expired change reloads the time changed by the salon', async ({ page }) => {
  let changed = false;
  await page.route(path, (route) =>
    route.fulfill({ json: changed ? { ...visit, ...slot, canChange: false } : visit }),
  );
  await page.route(path + '/cancel', (route) => {
    changed = true;
    return route.fulfill({ status: 409, json: { error: { code: 'TOO_LATE_TO_CHANGE' } } });
  });
  await page.goto('/pl/m/c41?action=cancel');
  await page.getByRole('button', { name: 'Tak, odwołaj' }).click();
  await expect(page.locator('.summary')).toContainText(slot.time);
  await expect(page.getByRole('button', { name: 'Zmień termin' })).toHaveCount(0);
});

test('share includes public details only and actions fit 320px with double text', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'share', {
      value: async (data: ShareData) => {
        document.body.dataset.shared = JSON.stringify(data);
      },
    }),
  );
  await page.route(path, (route) =>
    route.fulfill({ json: { ...visit, wishes: { ...visit.wishes, note: 'private note' } } }),
  );
  await page.goto('/pl/m/c41');
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  await page.getByRole('button', { name: /Udostępnij wizytę/ }).click();
  const shared = await page.locator('body').getAttribute('data-shared');
  expect(shared).toContain(visit.time);
  expect(shared).not.toMatch(/private note|c41|\/m\//);
  const width = () => page.evaluate(() => document.documentElement.scrollWidth);
  expect(await width()).toBe(320);
  await page.getByRole('button', { name: 'Zmień termin' }).click();
  await page.getByText(slot.time, { exact: true }).click();
  expect(await width()).toBe(320);
});

for (const status of [403, 404, 410]) {
  test('unavailable link hides visit details on ' + status, async ({ page }) => {
    await page.route(path, (route) =>
      route.fulfill({ status, json: { error: { code: 'NOT_FOUND' } } }),
    );
    await page.goto('/pl/m/c41?action=cancel');
    await expect(page.locator('.note')).toBeVisible();
    await expect(page.locator('.summary, textarea')).toHaveCount(0);
  });
}

test('changing the proposed time one minute before cutoff starts a new request', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(Date.parse(visit.changeableUntil) - 60000));
  const next = { ...slot, time: '13:00', start: '2027-01-12T12:00:00.000Z' };
  await page.route(availability, (route) => route.fulfill({ json: { slots: [slot, next] } }));
  const keys: string[] = [];
  await page.route(path + '/reschedule', (route) => {
    keys.push(route.request().headers()['idempotency-key']!);
    return keys.length === 1 ? route.abort() : route.fulfill({ json: { ...visit, ...next } });
  });
  await page.goto('/pl/m/c41?action=move');
  for (const choice of [slot, next]) {
    await page.getByText(choice.time, { exact: true }).click();
    await page.getByRole('button', { name: 'Tak, przenieś' }).click();
    if (choice === slot) await expect(page.locator('#manage-move-error')).toBeVisible();
  }
  // The proposal is a ".summary" too until the answer closes it: read the visit's own.
  await expect(page.locator('.summary:not([role=alertdialog])')).toContainText(next.time);
  expect(new Set(keys).size).toBe(2);
});
