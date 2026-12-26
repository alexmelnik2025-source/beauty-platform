import { expect, test, type Page, type Route } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { serveApp } from './mobile-app';
import { openNewClient, openOtherTime } from './new-visit';

const date = '2026-10-25';
const org = '/v1/organizations/org';
const salon = org + '/locations/salon';
const location = { id: 'salon', name: 'Salon', timezone: 'Europe/Warsaw', currency: 'PLN' };
const service = {
  id: 'cut',
  name: 'Strzyżenie',
  active: true,
  durationMinutes: 30,
  priceGrosze: 5000,
  staffIds: ['anna'],
  sortOrder: 0,
};
const staff = { id: 'anna', displayName: 'Anna', active: true, serviceIds: ['cut'], sortOrder: 0 };
const customer = {
  id: 'jan',
  name: 'Jan Kowalski',
  locale: 'pl',
  phone: '+48600100200',
  email: null,
  version: 1,
  tags: [],
  note: null,
  marketingConsent: null,
  summary: {},
  visits: [],
  products: { purchases: [], totals: [] },
};
const tillReport = {
  date,
  currency: 'PLN',
  expectedCashGrosze: 2500,
  visitsCashGrosze: 2500,
  visitsProductsGrosze: 0,
  visitsVoucherGrosze: 0,
  vouchersCashGrosze: 0,
  cashInGrosze: 0,
  cashOutGrosze: 0,
  otherPayments: [],
  movements: [],
  close: null,
  unclosedDay: null,
};
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'test'));
  const replies: Record<string, unknown> = {
    '/v1/auth/refresh': { accessToken: 'test' },
    '/v1/me': {
      user: { id: 'owner' },
      organizations: [{ id: 'org', name: 'Salon', role: 'owner' }],
    },
    [org + '/locations']: [location],
    [org + '/permissions']: { me: { role: 'owner', permissions: {} } },
    [org + '/customers']: [customer],
    [org + '/customers/jan']: customer,
    [salon + '/calendar']: {
      from: date,
      to: date,
      location,
      staff: [{ ...staff, days: [] }],
      appointments: [],
    },
    [salon + '/services']: [service],
    [salon + '/staff']: [staff],
    [salon + '/time-blocks']: [],
    [salon + '/availability']: { durationMinutes: 30, slots: [] },
    [salon + '/reports/till-close']: tillReport,
    [salon + '/reports']: {
      from: date,
      to: date,
      location,
      scope: 'location',
      totals: { completed: 1, paid: 1, revenueGrosze: 2500 },
      payments: [],
      tips: { totalGrosze: 0 },
    },
  };
  await page.route('**/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return path in replies
      ? route.fulfill({ json: replies[path] })
      : route.fulfill({ status: 404, json: {} });
  });
  await page.goto(app.url);
});

test('retry availability for the selected day and book a past visit at the first Warsaw 02:30', async ({
  page,
}) => {
  await page.route('**/availability?*', (route) => route.abort('connectionreset'), { times: 1 });
  await button(page, pl.day.actions).click();
  await button(page, pl.newVisit.title).click();
  await button(page, /^Strzyżenie ·/).click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(page.getByText(pl.newVisit.noTimes)).toHaveCount(0);
  await page.getByRole('button', { name: pl.offline.retry, exact: true }).click();
  await expect(page.getByText(pl.newVisit.noTimes)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);

  await openOtherTime(page, pl.newVisit);
  await page.getByRole('checkbox', { name: pl.newVisit.walkIn }).click();
  await page.getByLabel(pl.newVisit.startTime).fill('02:30');
  await page.getByRole('checkbox', { name: pl.newVisit.paid }).click();
  const card = page.getByRole('radio', { name: pl.visit.paymentMethods.card, exact: true });
  await card.click();
  await expect(card).toBeChecked();
  await openNewClient(page, pl.newVisit, customer.name);
  await page.getByLabel(pl.newVisit.phone, { exact: true }).fill(customer.phone);
  const path = '**' + salon + '/appointments';
  await page.route(path, (route) => route.fulfill({ status: 201, json: { id: 'saved', date } }));
  const [request] = await Promise.all([
    page.waitForRequest(path),
    button(page, pl.newVisit.save + ' · 50 zł').click(),
  ]);
  expect(request.method()).toBe('POST');
  expect(request.postDataJSON()).toMatchObject({
    start: date + 'T00:30:00.000Z',
    alreadyHappened: true,
    paid: true,
    paymentMethod: 'card',
  });
});

test('a reopened visit can retry its saved client without choosing again', async ({ page }) => {
  await button(page, pl.day.actions).click();
  await button(page, pl.newVisit.title).click();
  await button(page, /^Strzyżenie ·/).click();
  await page.getByLabel(pl.newVisit.search).fill('Ja');
  await button(page, customer.name + ' · ' + customer.phone).click();
  await button(page, pl.newVisit.back).click();
  await page.route('**' + org + '/customers/jan', (route) => route.abort('connectionreset'), {
    times: 1,
  });
  await button(page, pl.day.actions).click();
  await button(page, pl.newVisit.title).click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(button(page, pl.newVisit.save + ' · 50 zł')).toBeDisabled();
  await page.getByRole('button', { name: pl.offline.retry, exact: true }).click();
  await expect(page.getByText('✓ ' + customer.name + ' · ' + customer.phone)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a duplicate contact error stays with the email until it is edited', async ({ page }) => {
  await page.getByRole('tab', { name: pl.clients.open, exact: true }).click();
  await button(page, pl.clients.card + ': ' + customer.name).click();
  await button(page, pl.clientCard.edit).click();
  const email = page.getByLabel(pl.clientCard.email, { exact: true });
  await email.fill('old@example.com');
  await page.route('**' + org + '/customers/jan', (route) =>
    route.fulfill({
      status: 409,
      json: { error: { code: 'CUSTOMER_EMAIL_EXISTS', message: 'Duplicate' } },
    }),
  );
  await button(page, pl.clientCard.saveEdit).click();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert')).toContainText(pl.clientCard.emailExists);
  await email.fill('new@example.com');
  await expect(email).toHaveAttribute('aria-invalid', 'false');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a cash movement keeps its draft on disconnect and blocks a concurrent count', async ({
  page,
}) => {
  await page.getByTestId('calendar-summary-action').click();
  const till = page.getByTestId('till');
  await till.getByRole('button', { name: pl.navigation.more }).click();
  await expect(till.getByText(pl.day.tillMoves + ' (0)')).toBeVisible();
  await button(page, pl.day.tillMove).click();
  const form = till.getByTestId('till-move-form');
  const amount = form.getByLabel(fill(pl.day.tillMoveAmount, { currency: 'PLN' }));
  const note = form.getByLabel(pl.day.tillMoveNote);
  const save = form.getByRole('button', { name: pl.day.tillSave });
  await save.click();
  await expect(amount).toHaveAttribute('aria-invalid', 'true');
  await expect(note).toHaveAttribute('aria-invalid', 'true');
  await amount.fill('12,50');
  await note.fill('Ręczniki');
  const body = { date, amountGrosze: 1250, kind: 'out', note: 'Ręczniki' };
  const writes: unknown[] = [];
  let pending: Route | undefined;
  await page.route('**' + salon + '/reports/till-movements', (route) => {
    expect(route.request().method()).toBe('POST');
    writes.push(route.request().postDataJSON());
    if (writes.length === 1) {
      pending = route;
      return;
    }
    return route.fulfill({
      json: {
        ...tillReport,
        expectedCashGrosze: 1250,
        cashOutGrosze: 1250,
        movements: [{ ...body, id: 'move', createdByName: 'Anna', createdAt: date + 'T11:00:00Z' }],
      },
    });
  });
  const twice = () =>
    save.evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
  await twice();
  await expect.poll(() => writes).toEqual([body]);
  await expect(button(page, pl.day.tillClose)).toBeDisabled();
  await pending!.abort('connectionreset');
  await expect(form.page().getByTestId('offline-banner').getByRole('alert')).toHaveText(
    pl.offline.title,
  );
  await expect(amount).toHaveValue('12,50');
  await expect(note).toHaveValue(body.note);
  await twice();
  await expect(till.getByTestId('till-moves')).toContainText(body.note);
  await expect(button(page, pl.day.tillClose)).toBeEnabled();
  expect(writes).toEqual([body, body]);
});
