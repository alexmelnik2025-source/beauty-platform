import { windowControls } from './waitlist-window-controls';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { addDays } from '../../mobile-client/src/api';
import { BOOKING_DAYS } from '../../mobile-client/src/booking';
import { formatDay } from '../../mobile-client/src/format';
import { fill } from '../../mobile-client/src/i18n';
import { pl } from '../../mobile-client/src/locales/pl';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const today = '2026-12-03';
const service = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Strzyżenie',
  durationMinutes: 30,
  priceGrosze: 7000,
  priceFromGrosze: 7000,
  priceToGrosze: 7000,
};
const salon = {
  slug: 'studio',
  name: 'Studio IS',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  city: 'Warszawa',
  addressLine: 'Prosta 1',
  postalCode: '00-001',
  languages: [],
  todayHours: { date: today, intervals: [] },
  openingHours: [],
  photos: [],
  categories: [],
  services: [service],
  staff: [
    {
      id: 'ola',
      displayName: 'Ola',
      serviceIds: [service.id],
      prices: [],
      languages: [],
      specialties: [],
      rating: null,
      reviewCount: 0,
    },
  ],
};
const base = '**/v1/public/locations/' + salon.slug;
const waitlist = '**/v1/client/waitlist';

function reply(page: Page, path: string, json: unknown) {
  return page.route(path, (route) => route.fulfill({ json }));
}

async function expectTarget(control: Locator) {
  await expectFits(control);
  const box = (await control.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(today + 'T10:00:00Z'));
  await reply(page, base, salon);
});

async function openWaitlist(page: Page, freeDates: string[]) {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'is-client'));
  await reply(page, '**/v1/client/me', { email: 'anna@example.com', locale: 'pl' });
  await reply(page, '**/v1/client/appointments?scope=*', { items: [] });
  await reply(page, waitlist, { items: [] });
  await reply(page, base + '/availability?*', {
    slots: freeDates.map((date) => ({
      date,
      start: date + 'T09:00:00Z',
      time: '10:00',
      staffIds: ['ola'],
    })),
  });
  await page.goto(app.url + '/pl/b/studio?service=' + service.id);
  await page.getByRole('button', { name: pl.waitlist.open, exact: true }).click();
  const panel = page.getByRole('region', { name: pl.waitlist.title });
  await enlargeText(panel.getByRole('heading'));
  return panel;
}

test('waitlist explains a refusal on the chosen date and retries a different date once', async ({
  page,
}) => {
  const panel = await openWaitlist(page, []);
  const name = panel.getByRole('textbox', { name: pl.book.name });
  const first = panel.getByRole('button', {
    name: pl.waitlist.wait + ': ' + formatDay(today, 'pl'),
    exact: true,
  });
  const tomorrow = addDays(today, 1);
  const second = panel.getByRole('button', {
    name: pl.waitlist.wait + ': ' + formatDay(tomorrow, 'pl'),
    exact: true,
  });
  const writes: unknown[] = [];
  await page.route(waitlist + '/locations/studio', (route) => {
    writes.push(route.request().postDataJSON());
    if (writes.length === 1)
      return route.fulfill({ status: 409, json: { error: { code: 'SLOTS_AVAILABLE' } } });
    if (writes.length === 2) return route.abort('connectionreset');
    return route.fulfill({ json: { date: tomorrow, status: 'waiting', alreadyWaiting: false } });
  });
  await expectTarget(name);
  await expectTarget(first);
  await first.click();
  await expect(name).toHaveAccessibleDescription('! ' + pl.waitlist.nameNeeded);
  await name.fill(' Anna ');
  const hours = windowControls(panel);
  await expectTarget(hours.toggle);
  await hours.toggle.check();
  await hours.pick('to', '12:00');
  await first.click();
  await expect(hours.to).toHaveAccessibleDescription(hours.error);
  expect(writes).toHaveLength(0);
  await hours.pick('to', '12:30');
  await first.click();
  await expect(first).toHaveAccessibleDescription('! ' + pl.waitlist.slotsAvailable);
  await expect(first).toHaveAttribute('aria-invalid', 'true');
  await expect(second).toHaveAccessibleDescription('');
  await expectFits(panel.getByRole('alert'));
  await second.click();
  await expect(panel.getByRole('alert')).toHaveText(pl.error.network);
  await expect(first).toHaveAccessibleDescription('');
  await expect(name).toHaveValue(' Anna ');
  await expect(hours.to).toContainText('12:30');
  await expect(hours.toggle).toBeChecked();
  const retry = panel.getByRole('button', { name: pl.retry });
  await expectTarget(retry);
  await retry.evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  await expect(panel.getByRole('status')).toHaveText(
    fill(pl.waitlist.joined, { day: formatDay(tomorrow, 'pl') }),
  );
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  expect(writes).toHaveLength(3);
  expect(writes[1]).toMatchObject({
    date: tomorrow,
    name: 'Anna',
    windowFrom: '12:00',
    windowTo: '12:30',
  });
  expect(writes[2]).toEqual(writes[1]);
});

test('waitlist explains when every day has free times', async ({ page }) => {
  const panel = await openWaitlist(
    page,
    Array.from({ length: BOOKING_DAYS }, (_, i) => addDays(today, i)),
  );
  await expect(panel.getByRole('status')).toHaveText(pl.waitlist.noFullDays);
  await expectFits(panel.getByRole('status'));
  await expect(panel.getByRole('button')).toHaveCount(0);
  await expect(panel.getByRole('textbox')).toHaveCount(0);
});

async function openSalon(page: Page) {
  await page.addInitScript(
    (item) => localStorage.setItem('beauty.catalog.recent', JSON.stringify([item])),
    { slug: salon.slug, name: salon.name },
  );
  await reply(page, '**/v1/public/locations?*', {
    items: [],
    total: 0,
    page: 1,
    pageCount: 0,
    openNowCount: 0,
    specialtyCounts: {},
    languageCounts: {},
  });
  await reply(page, base + '/free-today', { staffIds: [] });
  await reply(page, base + '/reviews', { enabled: false, items: [] });
  await page.goto(app.url);
  await page
    .getByRole('group', { name: pl.catalog.recent })
    .getByRole('button', { name: salon.name })
    .click();
  await enlargeText(page.getByRole('heading', { name: salon.name, exact: true }));
}

test('the salon QR fits at 130% and reopens with the same booking code', async ({ page }) => {
  await openSalon(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByRole('tab', { name: pl.salon.about, exact: true }).click();
  await expectTarget(button(pl.salon.qrShow));
  await button(pl.salon.qrShow).click();
  const qr = page.getByRole('img', { name: pl.salon.qrAlt, exact: true });
  await expectFits(qr);
  const box = (await qr.boundingBox())!;
  expect(box.width).toBeCloseTo(box.height, 0);
  const path = await qr.locator('svg path').getAttribute('d');
  expect(path).toBeTruthy();
  await button(pl.salon.qrHide).click();
  await expect(qr).toHaveCount(0);
  await button(pl.salon.qrShow).click();
  await expect(qr.locator('svg path')).toHaveAttribute('d', path!);
});

test('a pasted voucher survives a disconnect and shows used and expired results in the sheet', async ({
  page,
}) => {
  const lookups: string[] = [];
  await page.route(base + '/gift-vouchers/*', (route) => {
    const code = new URL(route.request().url()).pathname.split('/').pop()!;
    lookups.push(code);
    if (lookups.length === 1) return route.abort('connectionreset');
    const used = code === 'USED-1234';
    return route.fulfill({
      json: {
        code,
        status: used ? 'used' : 'expired',
        amountGrosze: 2000,
        balanceGrosze: used ? 0 : 1500,
        validUntil: used ? null : '2026-11-30',
        currency: 'PLN',
      },
    });
  });
  await openSalon(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button(pl.salon.voucherTitle).click();
  const code = page.getByRole('textbox', { name: pl.voucherCheck.code });
  await expectTarget(code);
  const check = button(pl.voucherCheck.check);
  await expect(check).toBeDisabled();
  const printed = '   used     -     1234   ';
  await code.fill(printed);
  await expectTarget(check);
  await check.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(code).toHaveAccessibleDescription(pl.error.network);
  await expect(code).toHaveValue(printed);
  await code.locator('..').getByRole('button', { name: pl.retry, exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: pl.voucherCheck.statusUsed }),
  ).toContainText(pl.voucherCheck.noEnd);
  await button(pl.voucherCheck.another).click();
  await expect(code).toHaveValue('');
  await code.fill('expi - 4567');
  await expect(code).toHaveAccessibleDescription('');
  await code.press('Enter');
  const result = page.getByRole('status').filter({ hasText: pl.voucherCheck.statusExpired });
  await expect(result).toContainText(
    fill(pl.voucherCheck.validUntil, { date: '30 listopada 2026' }),
  );
  await expectFits(result);
  await expect(result).toContainText('15 zł');
  const fieldBox = (await page
    .getByRole('heading', { name: pl.voucherCheck.title, exact: true })
    .boundingBox())!;
  const resultBox = (await result.boundingBox())!;
  expect(resultBox.y).toBeGreaterThanOrEqual(fieldBox.y + fieldBox.height - 1);
  expect(resultBox.y + resultBox.height).toBeLessThanOrEqual(
    (await button(pl.voucherCheck.another).boundingBox())!.y + 1,
  );
  expect(lookups).toEqual(['USED-1234', 'USED-1234', 'EXPI-4567']);
});
