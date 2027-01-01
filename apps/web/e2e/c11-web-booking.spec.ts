import { test, expect, type Page } from '@playwright/test';
import { formatDay } from '../lib/time';

test.use({ timezoneId: 'America/New_York' });
const path = '/v1/public/locations/c11';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const contact = { name: 'Jan Test', phone: '+48600123456', email: 'jan@example.com' };
const slot = (date: string, time = '10:00') => ({
  date,
  time,
  start: date + 'T' + time + ':00+01:00',
});
const hold = {
  holdId: 'one',
  holdToken: 'token',
  serviceName: 'Cut',
  staffName: 'Anna',
  priceGrosze: 5000,
  listPriceGrosze: null,
  currency: 'PLN',
  ...slot('2030-01-02'),
};
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-01-01T22:59:00Z'));
  await page.route('**/v1/**', async (route) => {
    const url = new URL(route.request().url());
    switch (url.pathname) {
      case path:
        return route.fulfill({
          json: {
            slug: 'c11',
            name: 'Salon',
            timezone: 'Europe/Warsaw',
            currency: 'PLN',
            categories: [],
            services: ['cut', 'trim'].map((id) => ({
              id,
              name: id,
              priceGrosze: 5000,
              priceFromGrosze: 5000,
              priceToGrosze: 5000,
              durationMinutes: 30,
            })),
            staff: ['Anna', 'Olga'].map((id) => ({
              id,
              displayName: id,
              serviceIds: ['cut', 'trim'],
              specialties: [],
              prices: [],
              languages: [],
            })),
          },
        });
      case path + '/availability':
        return route.fulfill({ json: { slots: [slot('2030-01-02')] } });
      case path + '/holds':
        return route.fulfill({ json: { ...hold, expiresAt: '2030-01-01T23:04:00Z' } });
      case '/v1/public/holds/one/code':
        return route.fulfill({ json: { channel: 'email' } });
      default:
        return route.fulfill({ status: 404, json: {} });
    }
  });
});
const openTimes = (page: Page) => page.goto('/pl/b/c11?service=cut&staff=Anna');

test('retry a lost hold response with the same key', async ({ page }) => {
  const keys: string[] = [];
  await page.route('**/c11/holds', (route) => {
    keys.push(route.request().headers()['idempotency-key']!);
    return keys.length === 1 ? route.abort() : route.fallback();
  });
  await openTimes(page);
  await button(page, '10:00').click();
  await button(page, '10:00').click();
  await expect(page.locator('#booking-name')).toBeVisible();
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  await button(page, 'Zmień').click();
  await button(page, '10:00').click();
  await expect(page.locator('#booking-name')).toBeVisible();
  expect(keys).toHaveLength(3);
  expect(keys[2]).not.toBe(keys[0]);
});

for (const changeService of [false, true]) {
  test(`ignore late times after changing ${changeService ? 'service and specialist' : 'specialist'}`, async ({
    page,
  }) => {
    const pending = page.waitForRequest(/availability.*staffId=Anna/);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/availability.*staffId=Anna/, async (route) => {
      await gate;
      await route.fulfill({ json: { slots: [slot('2030-01-02', '11:00')] } });
    });
    await openTimes(page);
    const request = await pending;
    await button(page, 'Wstecz').click();
    if (changeService) {
      await button(page, 'Wstecz').click();
      await page.getByText('trim', { exact: true }).click();
    }
    await page.getByRole('button', { name: /Olga/ }).click();
    await expect(button(page, '10:00')).toBeVisible();
    release();
    await (await request.response())!.finished();
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await expect(page.locator('.times')).toHaveText('10:00');
  });
}

test('not me clears consent and prevents a late profile from restoring private data', async ({
  page,
}) => {
  await page.addInitScript((saved) => {
    localStorage.setItem('bp_booking_contact', JSON.stringify(saved));
    localStorage.setItem('bp_booking_wishes', JSON.stringify({ note: 'private' }));
  }, contact);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/me/contact', async (route) => {
    await gate;
    await route.fulfill({ json: contact });
  });
  await openTimes(page);
  await button(page, '10:00').click();
  await page.locator('#booking-terms').check();
  await page.getByText('To nie ja — wyczyść dane').click();
  await expect(page.locator('#booking-terms')).not.toBeChecked();
  const response = page.waitForResponse('**/me/contact');
  release();
  await (await response).finished();
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await expect(page.locator('#booking-name')).toHaveValue('');
  await expect(page.locator('input[type=email]')).toHaveValue('');
  await expect(page.locator('input[type=tel]')).not.toHaveValue(/600/);
  expect(await page.evaluate(() => localStorage.getItem('bp_booking_contact'))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('bp_booking_wishes'))).toBeNull();
});

test('after expiry across salon midnight the new hold starts with an empty code', async ({
  page,
}) => {
  await openTimes(page);
  await button(page, '10:00').click();
  await page.locator('#booking-name').fill(contact.name);
  await page.locator('input[type=tel]').fill('600123456');
  await page.locator('input[type=email]').fill(contact.email);
  await page.locator('#booking-terms').check();
  await button(page, 'Wyślij kod').click();
  await page.locator('#booking-code').fill('123456');
  await page.clock.setFixedTime(new Date('2030-01-01T23:05:00Z'));
  await expect(button(page, '10:00')).toBeVisible();
  await expect
    .soft(page.locator('.day-strip button').first())
    .toHaveAccessibleName(formatDay('2030-01-02', 'pl-PL'));
  await page.route('**/c11/holds', (route) =>
    route.fulfill({ json: { ...hold, holdId: 'two', expiresAt: '2030-01-01T23:10:00Z' } }),
  );
  await page.route('**/two/code', (route) => route.fulfill({ json: { channel: 'email' } }));
  await button(page, '10:00').click();
  await button(page, 'Wyślij kod').click();
  await expect(page.locator('#booking-code')).toHaveValue('');
});

test('fields and errors fit at 320px with double text, including a repeated invalid code', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openTimes(page);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  await button(page, '10:00').click();
  const send = button(page, 'Wyślij kod');
  await send.click();
  async function fits(selector: string) {
    const item = page.locator(selector);
    await expect(item).toBeVisible();
    const box = await item.boundingBox();
    expect.soft(box!.x).toBeGreaterThanOrEqual(0);
    expect.soft(box!.x + box!.width).toBeLessThanOrEqual(320);
  }
  for (const selector of ['#booking-name', '#name-error', 'form .btn--block']) await fits(selector);
  await page.locator('#booking-name').fill(contact.name);
  await page.locator('input[type=tel]').fill('600123456');
  await page.locator('input[type=email]').fill(contact.email);
  await page.locator('#booking-terms').check();
  await send.click();
  await button(page, 'Popraw e-mail lub telefon').click();
  await expect(page.locator('#booking-name')).toHaveValue(contact.name);
  await send.click();
  const keys: string[] = [];
  await page.route('**/one/confirm', (route) => {
    keys.push(route.request().headers()['idempotency-key']!);
    return route.fulfill({ status: 400, json: { error: { code: 'INVALID_CODE' } } });
  });
  for (let i = 0; i < 2; i++) {
    await page.locator('#booking-code').fill('123456');
    await button(page, 'Potwierdź wizytę').click();
    await expect(page.locator('#code-error')).toBeVisible();
  }
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  for (const selector of ['#booking-code', '#code-error', 'form .btn--block']) await fits(selector);
});

test('a failed sign-out is said and "not me" can be pressed again', async ({ page }) => {
  await page.route('**/me/contact', (route) => route.fulfill({ json: contact }));
  let outs = 0;
  await page.route('**/v1/client/auth/logout', (route) =>
    ++outs === 1 ? route.abort() : route.fulfill({ status: 204 }),
  );
  await openTimes(page);
  await button(page, '10:00').click();
  await expect(page.locator('input[type=email]')).toHaveValue(contact.email);
  const notMe = page.getByText('To nie ja — wyczyść dane');
  await notMe.click();
  const failure = page.locator('#details-action-error');
  await expect(failure).not.toBeEmpty();
  await expect(page.locator('#booking-name')).toHaveValue('');
  await expect(page.locator('input[type=email]')).toHaveValue('');
  await notMe.click();
  await expect(notMe).toHaveCount(0);
  await expect(failure).toHaveCount(0);
  expect(outs).toBe(2);
});

test('"not me" without an account clears the saved details and reports no error', async ({
  page,
}) => {
  await page.addInitScript(
    (saved) => localStorage.setItem('bp_booking_contact', JSON.stringify(saved)),
    contact,
  );
  await page.route('**/me/contact', (route) => route.fulfill({ status: 401, json: {} }));
  await page.route('**/v1/client/auth/logout', (route) => route.fulfill({ status: 401, json: {} }));
  await openTimes(page);
  await button(page, '10:00').click();
  const out = page.waitForResponse('**/v1/client/auth/logout');
  const notMe = page.getByText('To nie ja — wyczyść dane');
  await notMe.click();
  await (await out).finished();
  await expect(page.locator('input[type=email]')).toHaveValue('');
  await expect(notMe).toHaveCount(0);
  await expect(page.locator('#details-action-error')).toHaveCount(0);
});
