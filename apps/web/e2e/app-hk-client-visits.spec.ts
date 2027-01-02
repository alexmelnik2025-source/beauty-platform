import { openClientTab } from './client-tabs';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import type { ClientAppointment, Slot, VisitProducts } from '../../mobile-client/src/api';
import { formatDay } from '../../mobile-client/src/format';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { auditLocales, enlargeText, expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

const visit: ClientAppointment = {
  id: 'hk-visit',
  salon: {
    name: 'Studio HK',
    slug: 'studio-hk',
    city: 'Warszawa',
    addressLine: '',
    postalCode: '',
    state: null,
    phone: null,
  },
  service: { id: 'cut', name: 'Classic', durationMinutes: 45, priceGrosze: 8000 },
  staff: { id: 'ola', displayName: 'Ola' },
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  status: 'confirmed',
  awaitingApproval: false,
  date: '2027-01-15',
  time: '10:00',
  start: '2027-01-15T09:00:00Z',
  end: '2027-01-15T09:45:00Z',
  changeableUntil: '2027-01-14T09:00:00Z',
  canChange: true,
  canChangeWishes: false,
  wishes: { mood: null, drink: null, note: null },
  wishQuestions: { mood: false, drinks: [], note: false },
  coupons: [],
  discountGrosze: 0,
  canRate: false,
  bookAgain: { slug: 'studio-hk', serviceId: 'cut', staffId: 'ola' },
};
const products: VisitProducts = {
  reservations: [
    {
      id: 'row',
      productId: 'wax',
      name: 'Studio Wax',
      status: 'reserved',
      quantity: 2,
      photoId: null,
      unitPriceGrosze: 2000,
      totalGrosze: 4000,
      createdAt: '2027-01-10T09:00:00Z',
    },
  ],
  available: [],
  currency: 'PLN',
  totalGrosze: 4000,
  canChange: true,
};
const taken: Slot = {
  date: visit.date,
  time: '12:00',
  start: '2027-01-15T11:00:00Z',
  staffIds: ['ola'],
  discountPercent: null,
};
const free: Slot = { ...taken, time: '13:00', start: '2027-01-15T12:00:00Z' };
const base = '**/v1/client/appointments/' + visit.id;
const upcoming = '**/v1/client/appointments?scope=upcoming';
const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });
const reply = (page: Page, url: string, json: unknown) =>
  page.route(url, (route) => route.fulfill({ json }));
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function pendingRequests(page: Page, path: string) {
  const requests: Route[] = [];
  await page.route(path, (route) => {
    requests.push(route);
  });
  return requests;
}

async function confirmOnce(dialog: Locator, name: string, requests: Route[], count: number) {
  const yes = button(dialog, name);
  await expectFits(yes);
  await yes.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(yes).toBeDisabled();
  await expect.poll(() => requests.length).toBe(count);
  return requests[count - 1]!;
}

for (const locale of auditLocales) {
  test.describe(locale, () => {
    test.use({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true, locale });
    const t = DICTIONARIES[locale];
    test.beforeEach(async ({ page }) => {
      await page.clock.setFixedTime(new Date('2027-01-13T10:00:00Z'));
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'hk-session'));
      await reply(page, '**/v1/client/me', { id: 'hk', email: 'hk@example.test', locale });
      await reply(page, '**/v1/client/waitlist', { items: [] });
      await reply(page, '**/v1/client/appointments?scope=past', { items: [] });
    });

    test('an offline first list retries and shows the empty state', async ({ page }) => {
      await reply(page, upcoming, { items: [] });
      // The start screen reads the same visits first.
      let offline = true;
      await page.route(upcoming, (route) =>
        offline ? route.abort('internetdisconnected') : route.fallback(),
      );
      await page.goto(app.url);
      await openClientTab(page, 'visits');
      const alert = page.getByRole('alert');
      await expect(alert).toHaveText(t.error.network);
      await enlargeText(alert);
      await expectFits(alert);
      const empty = page.getByText(t.visits.emptyUpcoming, { exact: true });
      await expect(empty).toHaveCount(0);
      const retry = button(page, t.retry);
      await expectFits(retry);
      offline = false;
      await retry.click();
      await expectFits(empty);
      await expect(alert).toHaveCount(0);
    });

    test('a taken time refreshes choices, a move keeps products and a late cancellation keeps the new time', async ({
      page,
    }) => {
      await reply(page, upcoming, { items: [visit] });
      await reply(page, base, visit);
      await reply(page, base + '/coupons', { applied: [], available: [] });
      await reply(page, base + '/photos', { items: [] });
      await reply(page, base + '/products', products);
      await reply(page, '**/availability?*', { slots: [free] });
      await page.route(
        '**/availability?*',
        (route) => route.fulfill({ json: { slots: [taken] } }),
        { times: 1 },
      );
      const moves = await pendingRequests(page, base + '/reschedule');
      const cancels = await pendingRequests(page, base + '/cancel');
      await page.goto(app.url);
      await openClientTab(page, 'visits');
      await enlargeText(page.getByRole('heading', { name: t.visits.title, exact: true }));
      await button(page, visit.time + ' ' + visit.service.name + ', ' + visit.salon.name).click();
      const card = page.getByRole('region', { name: t.visitProducts.title, exact: true });
      const pickup = card.getByText('Studio Wax × 2', { exact: true });
      await expectFits(pickup);
      await button(page, t.visit.move).click();
      await button(page, taken.time).click();
      const dialog = page.getByRole('alertdialog', { name: t.visit.move, exact: true });
      const first = await confirmOnce(dialog, t.visit.moveYes, moves, 1);
      await expect(button(page, taken.time)).toBeDisabled();
      expect(first.request().postDataJSON()).toMatchObject({ start: taken.start });
      await first.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN' } } });
      await expect(page.getByRole('alert')).toHaveText(t.visit.slotTaken);
      await expect(button(page, taken.time)).toHaveCount(0);
      await expect(
        page.getByRole('heading', {
          name: visit.time + ' · ' + formatDay(visit.date, locale),
          exact: true,
        }),
      ).toBeVisible();
      await expect(pickup).toBeVisible();
      await button(page, free.time).click();
      await expectFits(button(dialog, t.visit.moveNo));
      const second = await confirmOnce(dialog, t.visit.moveYes, moves, 2);
      expect(second.request().postDataJSON()).toMatchObject({ start: free.start });
      await second.fulfill({
        json: { ...visit, time: free.time, start: free.start, end: '2027-01-15T12:45:00Z' },
      });
      await expect(page.getByRole('status')).toHaveText(t.visit.moved);
      await expect(card).toContainText(t.visitProducts.statusReserved);
      await expectFits(pickup);
      await button(page, t.visit.cancel).click();
      const cancelDialog = page.getByRole('alertdialog', { name: t.visit.cancel, exact: true });
      await expectFits(button(cancelDialog, t.visit.cancelNo));
      const cancel = await confirmOnce(cancelDialog, t.visit.cancelYes, cancels, 1);
      await cancel.fulfill({ status: 409, json: { error: { code: 'TOO_LATE_TO_CHANGE' } } });
      await expect(page.getByRole('alert')).toHaveText(t.visit.tooLate);
      await expect(button(page, t.visit.cancel)).toHaveCount(0);
      await expect(
        page.getByRole('heading', {
          name: free.time + ' · ' + formatDay(visit.date, locale),
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.getByText(t.visits.status.cancelled, { exact: true })).toHaveCount(0);
      await expect(pickup).toBeVisible();
      expect([moves.length, cancels.length]).toEqual([2, 1]);
    });
  });
}

test('successful cancellation releases the pickup even when the opening request fails late', async ({
  page,
}) => {
  const t = DICTIONARIES.pl;
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'hk-session'));
  await reply(page, '**/v1/client/me', { id: 'hk', email: 'hk@example.test', locale: 'pl' });
  await reply(page, '**/v1/client/waitlist', { items: [] });
  await reply(page, '**/v1/client/appointments?scope=past', { items: [] });
  await reply(page, upcoming, { items: [visit] });
  const opening = await pendingRequests(page, base);
  await reply(page, base + '/products', products);
  await reply(page, base + '/cancel', { ...visit, status: 'cancelled', canChange: false });
  await reply(page, base + '/photos', { items: [] });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  const row = button(page, visit.time + ' ' + visit.service.name + ', ' + visit.salon.name);
  await expect(row).toBeVisible();
  await expect(page.getByText('Studio Wax × 2', { exact: true })).toHaveCount(0);
  const productReads = await pendingRequests(page, base + '/products');
  await row.click();
  await expect.poll(() => opening.length).toBe(1);
  await button(page, t.visit.cancel).click();
  await button(page.getByRole('alertdialog'), t.visit.cancelYes).click();
  await expect(page.getByRole('status')).toHaveText(t.visit.cancelled);
  await opening[0]!.abort('internetdisconnected');
  // After cancellation these rows can be put aside for a new booking only.
  await expect.poll(() => productReads.length).toBe(1);
  expect(productReads[0]!.request().method()).toBe('GET');
  await productReads[0]!.fulfill({ json: { ...products, canChange: false } });
  const rebook = page.getByRole('region', { name: t.visitProducts.moveTitle });
  await expect(rebook).toContainText('Studio Wax × 2');
  await expect(button(rebook, t.visitProducts.moveBook)).toBeEnabled();
  await expect(page.getByRole('region', { name: t.visitProducts.title, exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByRole('alert')).toHaveCount(0);
});
