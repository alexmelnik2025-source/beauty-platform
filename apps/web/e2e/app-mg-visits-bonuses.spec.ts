import { profileWords } from '../../mobile-client/src/screens/profile/words';
import { openClientTab } from './client-tabs';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { expect, test, type Page, type Locator, type Route } from '@playwright/test';
import type { ClientAppointment, Locale } from '../../mobile-client/src/api';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

const visit: ClientAppointment = {
  id: 'mg-visit',
  salon: {
    slug: 'studio',
    name: 'Studio MG',
    addressLine: 'Prosta 1',
    postalCode: '00-001',
    state: null,
    city: 'Warszawa',
    phone: null,
  },
  service: {
    id: 'cut',
    name: 'Strzyżenie z konsultacją i modelowaniem',
    durationMinutes: 45,
    priceGrosze: 8000,
  },
  staff: { id: 'ola', displayName: 'Aleksandra Wiśniewska' },
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  status: 'confirmed',
  awaitingApproval: false,
  date: '2026-12-03',
  time: '10:00',
  start: '2026-12-03T09:00:00Z',
  end: '2026-12-03T09:45:00Z',
  changeableUntil: '2026-12-02T09:00:00Z',
  canChange: true,
  canChangeWishes: false,
  wishes: { mood: null, drink: null, note: null },
  wishQuestions: { mood: false, drinks: [], note: false },
  coupons: [],
  discountGrosze: 0,
  canRate: false,
  bookAgain: { slug: 'studio', serviceId: 'cut', staffId: 'ola' },
};
const salon = {
  slug: 'studio',
  name: 'Studio MG',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  city: 'Warszawa',
  addressLine: 'Prosta 1',
  postalCode: '00-001',
  languages: [],
  todayHours: { date: '2026-12-02', intervals: [] },
  openingHours: [],
  photos: [],
  categories: [],
  services: [],
  staff: [],
};
const t = DICTIONARIES.pl;
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 844 }, locale: 'pl-PL' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const reply = (page: Page, path: string, json: unknown) =>
  page.route(path, (route) => route.fulfill({ json }));

async function session(page: Page, locale: Locale = 'pl') {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'mg'));
  await reply(page, '**/v1/client/me', { email: 'mg@example.test', locale });
  // The Profil tab's client card reads the name from the latest salon card.
  await reply(page, '**/v1/client/me/contact', {
    email: 'mg@example.test',
    name: null,
    phone: null,
  });
  await reply(page, '**/v1/client/waitlist', { items: [] });
  await reply(page, '**/v1/client/me/summary', {
    completed: 0,
    salons: 0,
    spent: [],
    firstVisitAt: null,
  });
  await reply(page, '**/v1/client/appointments?scope=*', { items: [] });
}

async function target(control: Locator) {
  await expect(control).toBeVisible();
  const box = (await control.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual((await control.page().viewportSize())!.width + 1);
}

for (const width of [320, 1280]) {
  test('visits, products and bonus balances at ' + width, async ({ page }) => {
    await session(page);
    await page.clock.install({ time: new Date('2026-12-02T09:00:00Z') });
    const past = {
      ...visit,
      id: 'past',
      date: '2026-12-01',
      start: '2026-12-01T09:00:00Z',
      end: '2026-12-01T09:45:00Z',
      status: 'completed',
      canChange: false,
    };
    await reply(page, '**/v1/client/appointments?scope=past', { items: [past] });
    await reply(page, '**/v1/client/appointments/past/products', { reservations: [] });
    const balances = [0, 1234567.896].map((balance, i) => ({
      organization: { id: String(i), name: 'Salon ' + i },
      balance,
      enabled: true,
      coupons: [],
      history: [],
      bonuses: [],
      tier: null,
    }));
    const reads: Route[] = [];
    await page.route('**/v1/client/loyalty', (route) => {
      reads.push(route);
    });
    await page.goto(app.url);
    await openClientTab(page, 'visits');
    await enlargeText(page.getByRole('heading', { name: t.visits.title, exact: true }));
    await page.setViewportSize({ width, height: 844 });
    await expect(page.getByText(t.visits.emptyUpcoming, { exact: true })).toBeVisible();
    const tab = (name: string) => page.getByRole('tab', { name, exact: true });
    await target(tab('Minione'));
    await tab('Minione').click();
    const row = button(page, visit.time + ' ' + visit.service.name + ', ' + visit.salon.name);
    await target(row);
    await page.getByRole('tab', { name: t.visits.profile, exact: true }).click();
    // Profile settings also have a 30 s timeout. Only loyalty should still be pending.
    await expect(page.getByRole('switch', { name: profileWords.pl.summary })).toBeEnabled();
    await tab(t.bonuses.tab).click();
    await expect.poll(() => reads.length).toBe(1);
    await page.clock.fastForward(31000);
    await expect(page.getByRole('alert')).toHaveText(t.error.network);
    const retry = button(page, t.visits.refresh);
    await target(retry);
    await retry.click();
    await expect.poll(() => reads.length).toBe(2);
    await reads[1]!.fulfill({ json: { items: balances } });
    for (const [name, amount] of [
      ['Salon 0', /^0\s*zł$/],
      ['Salon 1', /^1\s234\s567,90\s*zł$/],
    ] as const) {
      await expect(page.getByRole('region', { name }).getByText(amount)).toBeVisible();
    }
    await reads[0]!.fulfill({ json: { items: [] } });
    await reply(page, '**/v1/client/appointments?scope=upcoming', { items: [visit] });
    const card = '**/v1/client/appointments/' + visit.id;
    await reply(page, card, visit);
    await reply(page, card + '/photos', { items: [] });
    await reply(page, card + '/coupons', { applied: [], available: [] });
    await reply(page, card + '/products', {
      canChange: false,
      currency: 'PLN',
      reservations: [
        {
          id: 'r',
          productId: 'wax',
          status: 'reserved',
          name: 'Wosk MG',
          quantity: 2,
          totalGrosze: 4000,
          unitPriceGrosze: 2000,
          photoId: null,
        },
      ],
      available: [],
      totalGrosze: 4000,
    });
    await page.getByRole('tab', { name: t.appTitle, exact: true }).click();
    await tab(t.visits.upcoming).click();
    await target(row);
    await row.click();
    const products = page.getByRole('region', { name: t.visitProducts.title, exact: true });
    await expect(products).toContainText('Wosk MG × 2');
    await expect(products).toContainText(t.visitProducts.statusReserved);
    await expect(products).toContainText(/40\s*zł/);
  });

  test('voucher validation and recheck at ' + width, async ({ page }) => {
    const base = '**/v1/public/locations/studio';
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
    await reply(page, base, salon);
    await reply(page, base + '/reviews', { enabled: false, items: [] });
    await reply(page, base + '/free-today', { staffIds: [] });
    const reads: Route[] = [];
    await page.route(base + '/gift-vouchers/*', (route) => {
      reads.push(route);
    });
    await page.goto(app.url);
    await page
      .getByRole('group', { name: t.catalog.recent })
      .getByRole('button', { name: salon.name })
      .click();
    // The loading screen has the same heading and replaces it when the salon arrives.
    const openVoucher = button(page, t.salon.voucherTitle);
    await expect(openVoucher).toBeVisible();
    await enlargeText(page.getByRole('heading', { name: salon.name, exact: true }));
    await page.setViewportSize({ width, height: 844 });
    await openVoucher.click();
    const field = page.getByRole('textbox', { name: t.voucherCheck.code });
    await target(field);
    await field.fill('??');
    const check = button(page, t.voucherCheck.check);
    await target(check);
    await check.click();
    await expect(field).toHaveAccessibleDescription('! ' + t.voucherCheck.notFound);
    expect(reads).toHaveLength(0);
    await field.fill('MISS-0000');
    await check.click();
    await expect.poll(() => reads.length).toBe(1);
    await reads[0]!.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } });
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toHaveAccessibleDescription('! ' + t.voucherCheck.notFound);
    await expect(field).toHaveValue('MISS-0000');
    const printed = 'abcd - 1234';
    await field.fill(printed);
    await check.evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
    await expect.poll(() => reads.length).toBe(2);
    const voucher = {
      code: 'ABCD-1234',
      status: 'active',
      validUntil: null,
      currency: 'PLN',
      balanceGrosze: 1500,
      amountGrosze: 2000,
    };
    await reads[1]!.fulfill({ json: voucher });
    const balance = page.getByRole('status').filter({ hasText: '15 zł' });
    await expect(balance).toBeVisible();
    await button(page, t.voucherCheck.another).click();
    await expect(field).toHaveValue('');
    await field.fill(printed);
    await check.click();
    await expect.poll(() => reads.length).toBe(3);
    await reads[2]!.abort('connectionreset');
    await expect(field).toHaveAccessibleDescription(t.error.network);
    await expect(balance).toHaveCount(0);
    await expect(field).toHaveValue(printed);
    await field.locator('..').getByRole('button', { name: t.retry, exact: true }).click();
    await expect.poll(() => reads.length).toBe(4);
    await reads[3]!.fulfill({ json: { ...voucher, balanceGrosze: 500 } });
    await expect(balance).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: '5 zł' })).toBeVisible();
    expect(reads.map((route) => new URL(route.request().url()).pathname.split('/').pop())).toEqual([
      'MISS-0000',
      'ABCD-1234',
      'ABCD-1234',
      'ABCD-1234',
    ]);
  });
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  test('translated empty visits and bonuses in ' + locale, async ({ page }) => {
    const dict = DICTIONARIES[locale];
    await session(page, locale);
    await reply(page, '**/v1/client/loyalty', { items: [] });
    await page.goto(app.url);
    await openClientTab(page, 'visits');
    await expect(page.getByText(dict.visits.emptyUpcoming, { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: visitCopy[locale].pastTab, exact: true }).click();
    await expect(page.getByText(dict.visits.emptyPast, { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: dict.visits.profile, exact: true }).click();
    await page.getByRole('tab', { name: dict.bonuses.tab, exact: true }).click();
    await expect(page.getByText(dict.bonuses.empty, { exact: true })).toBeVisible();
  });
}
