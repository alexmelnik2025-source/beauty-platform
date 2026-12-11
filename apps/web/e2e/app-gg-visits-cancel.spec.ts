import { openClientTab } from './client-tabs';
import { expect, test, type Page } from '@playwright/test';
import type { ClientAppointment } from '../../mobile-client/src/api';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const visit: ClientAppointment = {
  id: 'gg-visit',
  salon: {
    slug: 'studio',
    name: 'Studio GG',
    addressLine: 'Prosta 1',
    postalCode: '00-001',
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
const path = '**/v1/client/appointments/gg-visit';
const upcoming = '**/v1/client/appointments?scope=upcoming';
const past = '**/v1/client/appointments?scope=past';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const row = (page: Page, time = visit.time) =>
  button(page, time + ' ' + visit.service.name + ', ' + visit.salon.name);

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

function reply(page: Page, url: string, json: unknown) {
  return page.route(url, (route) => route.fulfill({ json }));
}

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-02T08:59:55Z') });
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'gg-test'));
  await reply(page, '**/v1/client/me', { email: 'gg@example.test', locale: 'pl' });
  await reply(page, '**/v1/client/waitlist', { items: [] });
  await reply(page, '**/v1/client/me/summary', {
    completed: 0,
    salons: 0,
    spent: [],
    firstVisitAt: null,
  });
  await reply(page, upcoming, { items: [visit] });
  await reply(page, past, { items: [] });
  await reply(page, path, visit);
  await reply(page, path + '/coupons', { applied: [], available: [] });
  await reply(page, path + '/photos', { items: [] });
  await reply(page, path + '/products', {
    canChange: true,
    currency: 'PLN',
    reservations: [],
    available: [
      { id: 'wax', name: 'Wosk', brand: null, photoId: null, priceGrosze: 2000, available: true },
    ],
    totalGrosze: 0,
  });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await enlargeText(page.getByRole('heading', { name: t.visits.title, exact: true }));
  await expectFits(row(page));
  await row(page).click();
});

test('the salon deadline closes both actions and explains the refusal beside the button', async ({
  page,
}) => {
  const cancel = button(page, t.visit.cancel);
  await cancel.click();
  await page.clock.fastForward(6000);
  await page.route(path + '/cancel', (route) =>
    route.fulfill({ status: 409, json: { error: { code: 'TOO_LATE_TO_CHANGE' } } }),
  );
  await button(page, t.visit.cancelYes).click();
  await expect(cancel).toBeDisabled();
  await expect(button(page, t.visit.move)).toHaveCount(0);
  const alert = page.getByRole('alert').filter({ hasText: t.visit.tooLate });
  await expectFits(alert);
  const control = await cancel.boundingBox();
  const feedback = await alert.boundingBox();
  expect(Math.abs(feedback!.y - control!.y - control!.height)).toBeLessThan(16);
});

test('a timed-out cancellation retries the same write and history offers products only for a new booking', async ({
  page,
}) => {
  const cancelled: ClientAppointment = { ...visit, status: 'cancelled', canChange: false };
  const writes: string[] = [];
  let release!: () => void;
  const firstResponse = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(path + '/cancel', async (route) => {
    writes.push((await route.request().headerValue('idempotency-key')) ?? '');
    if (writes.length === 1) await firstResponse;
    await route.fulfill({ json: cancelled });
  });
  // The confirmed visit had an empty list. Cancellation must recheck it before rebooking.
  await expect(
    page
      .getByRole('region', { name: t.visitProducts.title, exact: true })
      .getByRole('button', { name: t.visitProducts.add }),
  ).toBeVisible();
  const productMethods: string[] = [];
  await page.route(path + '/products**', (route) => {
    productMethods.push(route.request().method());
    return route.fulfill({
      json: {
        canChange: false,
        currency: 'PLN',
        reservations: [
          {
            id: 'old',
            productId: 'wax',
            status: 'reserved',
            name: 'Wosk',
            quantity: 2,
            unitPriceGrosze: 2000,
            photoId: null,
            createdAt: '2026-12-01T10:00:00Z',
            totalGrosze: 4000,
          },
        ],
        available: [],
        totalGrosze: 4000,
      },
    });
  });
  await button(page, t.visit.cancel).click();
  const yes = button(page, t.visit.cancelYes);
  try {
    await yes.evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
    await expect(yes).toBeDisabled();
    await expect.poll(() => writes.length).toBe(1);
    await page.clock.fastForward(31000);
    const dialog = page.getByRole('alertdialog', { name: t.visit.cancel });
    await expect(dialog.getByRole('alert')).toHaveText(t.error.network);
    await dialog.getByRole('button', { name: t.retry }).click();
    await expect(page.getByRole('status').filter({ hasText: t.visit.cancelled })).toBeVisible();
    expect(writes[0]).toBeTruthy();
    expect(writes).toEqual([writes[0], writes[0]]);
  } finally {
    release();
  }

  const newBooking = page.getByRole('region', { name: t.visitProducts.moveTitle });
  await expect(newBooking).toContainText('Wosk × 2');
  await reply(page, upcoming, { items: [] });
  await reply(page, past, { items: [cancelled] });
  await reply(page, path, cancelled);
  await button(page, t.visit.back).click();
  await expect(page.getByText(t.visits.emptyUpcoming)).toBeVisible();
  await page.getByRole('tab', { name: 'Minione' }).click();
  await expectFits(row(page));
  await expect(row(page)).toContainText(t.visits.status.cancelled);
  const detailsRead = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith('/gg-visit'),
  );
  await row(page).click();
  await detailsRead;
  await expect(newBooking).toContainText('Wosk × 2');
  await expectFits(newBooking.getByRole('button', { name: t.visitProducts.moveBook }));
  await expect(newBooking.getByRole('button')).toHaveCount(1);
  await expect(button(page, t.visit.bookAgain)).toHaveCount(0);
  for (const label of [t.visitProducts.title, t.visitProducts.usedTitle]) {
    await expect(page.getByRole('region', { name: label, exact: true })).toHaveCount(0);
  }
  expect(productMethods).toEqual(['GET']);
});

test('returning after a lost move response keeps the row through a failed reload and reconciles the time on retry', async ({
  page,
}) => {
  const moved = {
    ...visit,
    time: '12:00',
    start: visit.date + 'T11:00:00Z',
    end: visit.date + 'T11:45:00Z',
  };
  await reply(page, '**/availability?*', {
    slots: [
      {
        date: moved.date,
        time: moved.time,
        start: moved.start,
        staffIds: [visit.staff.id],
        discountPercent: null,
      },
    ],
  });
  await page.route(path + '/reschedule', (route) => route.abort('connectionreset'));
  await button(page, t.visit.move).click();
  await button(page, moved.time).click();
  await button(page, t.visit.moveYes).click();
  await expect(page.getByRole('alertdialog').getByRole('alert')).toHaveText(t.error.network);
  await reply(page, upcoming, { items: [moved] });
  await page.route(upcoming, (route) => route.abort('connectionreset'), { times: 1 });
  await button(page, t.visit.back).click();
  await expect(page.getByRole('alert')).toHaveText(t.error.network);
  await expectFits(row(page));
  await button(page, t.visits.refresh).click();
  await expectFits(row(page, moved.time));
  await expect(row(page)).toHaveCount(0);
});
