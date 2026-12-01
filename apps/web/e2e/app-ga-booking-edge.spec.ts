import { expect, test, type Page } from '@playwright/test';
import { formatDay } from '../../mobile-client/src/format';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const base = '**/v1/public/locations/studio-ga';
const held = '**/v1/public/holds/ga';
const service = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Strzyżenie',
  durationMinutes: 30,
  priceGrosze: 9000,
  priceFromGrosze: 9000,
  priceToGrosze: 9000,
};
const staff = ['Ola', 'Jan'].map((displayName) => ({
  id: displayName,
  displayName,
  serviceIds: [service.id],
  prices: [],
  specialties: [],
  languages: [],
  reviewCount: 0,
  rating: null,
}));
const day = '2027-01-13';
const original = { date: day, time: '10:00', start: day + 'T09:00:00Z', staffIds: ['Jan'] };
const replacement = { ...original, time: '11:00', start: day + 'T10:00:00Z' };
const hold = {
  ...original,
  holdId: 'ga',
  holdToken: 'ga-token',
  expiresAt: '2027-01-12T23:09:30Z',
  serviceName: service.name,
  staffId: 'Jan',
  staffName: 'Jan',
  currency: 'PLN',
  priceGrosze: 9000,
  listPriceGrosze: null,
};
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });

test.use({
  viewport: { width: 320, height: 700 },
  isMobile: true,
  locale: 'pl-PL',
  timezoneId: 'America/Los_Angeles',
});
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2027-01-12T22:59:30Z') });
  await page.route(base, (r) =>
    r.fulfill({
      json: {
        slug: 'studio-ga',
        name: 'Studio GA',
        timezone: 'Europe/Warsaw',
        currency: 'PLN',
        services: [service],
        staff,
        categories: [],
      },
    }),
  );
  await page.route(base + '/availability?*', (r) => r.fulfill({ json: { slots: [original] } }));
  await page.route(base + '/holds', (r) => r.fulfill({ json: hold }));
  await page.route(held + '/code', (r) => r.fulfill({ json: { codeExpiresAt: hold.expiresAt } }));
});

async function selectStaff(page: Page) {
  await page.goto(app.url + '/pl/b/studio-ga?service=' + service.id);
  await button(page, /^Jan(?:,|$)/).click();
}
async function fillDetails(page: Page) {
  await field(page, t.book.name).fill('Anna Nowak');
  await field(page, t.book.phone).fill('600 100 200');
  await field(page, t.book.email).fill('anna@example.com');
  await page.getByRole('checkbox', { name: t.book.acceptTerms }).click();
}

for (const error of ['SLOT_TAKEN', 'HOLD_EXPIRED'] as const) {
  test(
    error + ' refreshes times for the selected specialist and keeps contact details',
    async ({ page }) => {
      await selectStaff(page);
      await button(page, original.time).click();
      await fillDetails(page);
      await button(page, t.book.sendCode).click();
      await field(page, t.book.codeTitle).fill('123456');
      const queries: URLSearchParams[] = [];
      await page.route(base + '/availability?*', (r) => {
        queries.push(new URL(r.request().url()).searchParams);
        return r.fulfill({ json: { slots: [replacement] } });
      });
      await page.route(held + '/confirm', (r) =>
        r.fulfill({
          status: error === 'SLOT_TAKEN' ? 409 : 410,
          json: { error: { code: error } },
        }),
      );
      await button(page, t.book.confirm).click();
      await expect(page.getByRole('alert')).toHaveText(
        error === 'SLOT_TAKEN' ? t.visit.slotTaken : t.book.HOLD_EXPIRED,
      );
      await expect(button(page, replacement.time)).toBeVisible();
      await expect(button(page, original.time)).toHaveCount(0);
      expect(queries.length).toBeGreaterThan(0);
      expect(
        queries.every((q) => q.get('serviceId') === service.id && q.get('staffId') === 'Jan'),
      ).toBe(true);
      await page.route(base + '/holds', (r) => {
        expect(r.request().postDataJSON()).toMatchObject({
          start: replacement.start,
          staffId: 'Jan',
          serviceId: service.id,
        });
        expect(r.request().postDataJSON()).not.toHaveProperty('releaseHoldToken');
        return r.fulfill({ json: { ...hold, ...replacement, holdId: 'ga-new' } });
      });
      await button(page, replacement.time).click();
      await expect(field(page, t.book.name)).toHaveValue('Anna Nowak');
      await expect(page.getByRole('checkbox', { name: t.book.acceptTerms })).toBeChecked();
    },
  );
}

test('back reopens the same hold and the local countdown releases it', async ({ page }) => {
  let holds = 0;
  await page.route(base + '/holds', (r) => {
    holds++;
    return r.fulfill({ json: hold });
  });
  await selectStaff(page);
  await button(page, original.time).click();
  await fillDetails(page);
  await button(page, t.book.sendCode).click();
  await button(page, t.book.back).click();
  await expect(field(page, t.book.email)).toHaveValue('anna@example.com');
  // Availability no longer includes a slot held by this client.
  const nextDay = '2027-01-14';
  await page.route(base + '/availability?*', (r) =>
    r.fulfill({
      json: { slots: [{ ...replacement, date: nextDay, start: nextDay + 'T10:00:00Z' }] },
    }),
  );
  await button(page, t.book.back).click();
  const heldDay = button(page, formatDay(day, 'pl'));
  await expect(heldDay).toHaveAttribute('aria-pressed', 'true');
  await button(page, formatDay(nextDay, 'pl')).click();
  await expect(button(page, replacement.time)).toBeVisible();
  await heldDay.click();
  await expect(button(page, original.time)).toHaveAttribute('aria-pressed', 'true');
  await button(page, original.time).click();
  await expect(field(page, t.book.name)).toHaveValue('Anna Nowak');
  expect(holds).toBe(1);
  await page.route(base + '/availability?*', (r) => r.fulfill({ json: { slots: [replacement] } }));
  await page.clock.fastForward(601_000);
  await expect(page.getByRole('alert')).toHaveText(t.book.HOLD_EXPIRED);
  await expect(button(page, replacement.time)).toBeVisible();
  await expect(button(page, original.time)).toHaveCount(0);
});

test('retry after lost replies replays the same hold and confirmation, even past expiry', async ({
  page,
}) => {
  const holdKeys: string[] = [];
  await page.route(base + '/holds', (r) => {
    holdKeys.push(r.request().headers()['idempotency-key']!);
    return holdKeys.length === 1 ? r.abort('connectionreset') : r.fulfill({ json: hold });
  });
  await page.route(held + '/code', (r) => r.abort('connectionreset'), { times: 1 });
  const confirmKeys: string[] = [];
  await page.route(held + '/confirm', (r) => {
    confirmKeys.push(r.request().headers()['idempotency-key']!);
    return confirmKeys.length === 1
      ? r.fulfill({ contentType: 'application/json', body: '{' })
      : r.fulfill({
          json: { manageToken: 'ga-visit', appointment: { ...original, service, staff: staff[1] } },
        });
  });
  await selectStaff(page);
  await button(page, original.time).click();
  await expect(page.getByRole('alert')).toHaveText(t.error.network);
  await button(page, original.time).click();
  await fillDetails(page);
  expect(holdKeys[0]).toBeTruthy();
  expect(holdKeys).toEqual([holdKeys[0], holdKeys[0]]);
  await button(page, t.book.sendCode).click();
  await expect(page.getByRole('alert')).toHaveText(t.error.network);
  await button(page, t.retry).click();
  await field(page, t.book.codeTitle).fill('123456');
  await button(page, t.book.confirm).click();
  await expect(page.getByRole('alert')).toHaveText(t.error.network);
  await page.clock.fastForward(601_000);
  await button(page, t.retry).click();
  await expect(page.getByRole('heading', { name: t.book.doneTitle })).toBeVisible();
  expect(confirmKeys[0]).toBeTruthy();
  expect(confirmKeys).toEqual([confirmKeys[0], confirmKeys[0]]);
  expect(holdKeys).toHaveLength(2);
});

test('the open calendar advances at Warsaw midnight while the device is still on the previous date', async ({
  page,
}) => {
  const previous = '2027-01-12';
  const ranges: string[] = [];
  await page.route(base + '/availability?*', (r) => {
    const q = new URL(r.request().url()).searchParams;
    if (q.get('staffId') === 'Jan') ranges.push(q.get('from')!);
    const late = { ...original, date: previous, time: '23:59', start: previous + 'T22:59:45Z' };
    return r.fulfill({
      json: { slots: q.get('from') === previous ? [late, original] : [original] },
    });
  });
  await selectStaff(page);
  await expect(button(page, '23:59')).toBeVisible();
  await page.clock.fastForward(31_000);
  await expect(button(page, original.time)).toBeVisible();
  await expect(button(page, formatDay(day, 'pl'))).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, formatDay(previous, 'pl'))).toHaveCount(0);
  expect(ranges).toEqual([previous, day]);
});
