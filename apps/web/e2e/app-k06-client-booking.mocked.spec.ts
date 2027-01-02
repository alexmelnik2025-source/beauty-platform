import { enlargeText, expectFits } from './app-audit-client-fixture';
import { expect, test, type Page } from '@playwright/test';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { formatDay } from '../../mobile-client/src/format';

const t = DICTIONARIES.pl;
const base = '**/v1/public/locations/studio-nz';
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 750 }, isMobile: true });

test('retry repeats the failed hold even when the remaining days did not load', async ({
  page,
}) => {
  const { path, slot } = await mockBookingSteps(page);
  await page.route(base + '/availability?*', (r) => {
    const q = new URL(r.request().url()).searchParams;
    return q.get('staffId') && q.get('from') !== q.get('to') ? r.abort() : r.fallback();
  });
  const keys: string[] = [];
  await page.route(base + '/holds', (r) => {
    keys.push(r.request().headers()['idempotency-key']!);
    return keys.length === 1 ? r.abort() : r.fallback();
  });
  await page.goto(app.url + path);
  await button(page, /^Ola,/).click();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText(t.error.network);
  await button(page, formatDay(slot.date, 'pl')).click();
  await expect(button(page, slot.time)).toBeVisible();
  await expect(alert).toContainText(t.error.network);
  await button(page, slot.time).click();
  await expect.poll(() => keys.length).toBe(1);
  await button(page, t.retry).click();
  await expect.poll(() => keys.length).toBe(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  await expect(page.getByLabel(t.book.name, { exact: true })).toBeVisible();
});

const confirm = '**/v1/client/holds/nz/confirm';

test('service to confirmation at 320px with large text, lost replies, back and double taps', async ({
  page,
}) => {
  const { path, slot, service, staff } = await mockBookingSteps(page, '11:00', undefined, true);
  const photos = '**/v1/public/holds/nz/photos';
  await page.route(photos, (r) => r.fulfill({ json: { items: [] } }));
  const tap = (name: string | RegExp) => button(page, name).click();
  const retry = async () => {
    await expect(page.getByRole('alert')).toContainText(t.error.network);
    await expectFits(button(page, t.retry));
    await tap(t.retry);
  };
  for (const url of [base, photos, '**/v1/client/me/contact', base + '/availability?*']) {
    await page.route(url, (r) => r.abort('connectionreset'), { times: 1 });
  }
  const holds: string[] = [];
  await page.route(base + '/holds', (r) => {
    holds.push(r.request().headers()['idempotency-key']!);
    return r.fallback();
  });
  const requests: { key: string; body: unknown }[] = [];
  await page.route(confirm, (r) => {
    requests.push({
      key: r.request().headers()['idempotency-key']!,
      body: r.request().postDataJSON(),
    });
    return requests.length === 1
      ? r.abort('connectionreset')
      : r.fulfill({
          json: {
            appointment: { id: 'visit', status: 'confirmed', ...slot, service, staff },
            manageToken: 'k06',
          },
        });
  });
  await page.goto(app.url + path);
  await retry();
  await expect(button(page, /^Ola,/)).toBeVisible();
  await expect(page.getByRole('alert')).toContainText(t.error.network);
  await tap(t.book.otherService);
  await enlargeText(page.getByRole('heading', { name: t.book.pickService }));
  await expectFits(button(page, /^Strzyżenie/));
  await page.route(base + '/availability?*', (r) => r.abort(), { times: 1 });
  await tap(/^Strzyżenie/);
  await retry();
  await expectFits(button(page, /^Ola,/));
  await page.route(base + '/availability?*', (r) => r.abort(), { times: 1 });
  await tap(/^Ola,/);
  await retry();
  await expectFits(button(page, slot.time));
  await button(page, slot.time).dblclick();
  await retry();
  const name = page.getByLabel(t.book.name, { exact: true });
  const phone = page.getByLabel(t.book.phone, { exact: true });
  await name.fill('Anna Nowak');
  await phone.fill('600100200');
  await tap(t.book.back);
  await expect(button(page, slot.time)).toHaveAttribute('aria-pressed', 'true');
  await tap(slot.time);
  await expect(name).toHaveValue('Anna Nowak');
  await expect(phone).toHaveValue('600100200');
  await expectFits(button(page, t.book.next));
  await tap(t.book.next);
  const wishes = page.getByTestId('summary-wishes');
  await expectFits(wishes);
  await wishes.click();
  await tap(t.wishStep.photosQ);
  await retry();
  await expect(button(page, t.wishStep.photosAdd)).toBeEnabled();
  await tap(t.wishStep.bookingMood.quiet);
  await tap(t.book.next);
  await expect(button(page, t.book.reserve)).toBeEnabled();
  await wishes.click();
  await expect(button(page, t.wishStep.bookingMood.quiet)).toHaveAttribute('aria-pressed', 'true');
  await tap(t.book.next);
  await expectFits(button(page, t.book.reserve));
  await button(page, t.book.reserve).dblclick();
  await expect(page.getByRole('alert')).toContainText(t.error.network);
  expect(requests).toHaveLength(1);
  await retry();
  await expectFits(page.getByRole('heading', { name: t.book.doneTitle }));
  expect(holds).toHaveLength(1);
  expect(requests[0]?.key).toBeTruthy();
  expect(requests[0]?.body).toMatchObject({
    name: 'Anna Nowak',
    phone: '+48600100200',
    wishes: { mood: 'quiet' },
  });
  expect(requests).toEqual([requests[0], requests[0]]);
});

test('a taken time disappears and only the replacement is confirmed', async ({ page }) => {
  const { path, slot, service, staff } = await mockBookingSteps(page, '11:00', {
    note: false,
    mood: false,
    drinks: [],
  });
  const later = { ...slot, time: '12:00', start: slot.date + 'T12:00:00+01:00' };
  const starts: string[] = [];
  await page.route(base + '/holds', (r) => {
    const body = r.request().postDataJSON();
    starts.push(body.start);
    expect(body).toMatchObject({ staffId: staff.id, serviceId: service.id });
    if (starts.length === 1)
      return r.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN' } } });
    return r.fulfill({
      json: {
        ...later,
        holdId: 'nz',
        holdToken: 'token',
        expiresAt: slot.date + 'T07:10:00Z',
        staffName: staff.displayName,
        serviceName: service.name,
        currency: 'PLN',
        priceGrosze: 8000,
        listPriceGrosze: null,
      },
    });
  });
  let confirmations = 0;
  await page.route(confirm, (r) => {
    confirmations++;
    return r.fulfill({
      json: {
        appointment: { id: 'later', status: 'confirmed', ...later, service, staff },
        manageToken: 'later',
      },
    });
  });
  await page.goto(app.url + path);
  await button(page, /^Ola,/).click();
  await expect(button(page, slot.time)).toBeVisible();
  await page.route(base + '/availability?*', (r) => r.fulfill({ json: { slots: [later] } }));
  await button(page, slot.time).click();
  await expect(page.getByRole('alert')).toContainText(t.visit.slotTaken);
  await expect(button(page, later.time)).toBeVisible();
  await expect(button(page, slot.time)).toHaveCount(0);
  await button(page, later.time).click();
  await page.getByLabel(t.book.name, { exact: true }).fill('Anna Nowak');
  await page.getByLabel(t.book.phone, { exact: true }).fill('600100200');
  await button(page, t.book.next).click();
  await expect(page.getByText(/^12:00 ·/)).toBeVisible();
  await button(page, t.book.reserve).click();
  await expect(page.getByRole('heading', { name: t.book.doneTitle })).toBeVisible();
  expect(starts).toEqual([slot.start, later.start]);
  expect(confirmations).toBe(1);
});
