import { openClientTab } from './client-tabs';
import { expect, test, type Page } from '@playwright/test';
import type { ClientAppointment } from '../../mobile-client/src/api';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const visit: ClientAppointment = {
  id: 'f046',
  salon: {
    slug: 'studio',
    name: 'Studio F046',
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

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function openVisits(page: Page, updated: ClientAppointment) {
  await page.clock.setFixedTime(new Date('2026-12-01T10:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'f046'));
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ json: { email: 'f046@example.test', locale: 'pl' } }),
  );
  await page.route('**/v1/client/waitlist', (r) => r.fulfill({ json: { items: [] } }));
  const past = updated.status === 'completed';
  await page.route('**/v1/client/me/summary', (r) =>
    r.fulfill({ json: { completed: 1, salons: 1, spent: [], firstVisitAt: updated.start } }),
  );
  await page.route('**/v1/client/appointments?scope=past', (r) =>
    r.fulfill({ json: { items: past ? [updated] : [] } }),
  );
  const upcoming = '**/v1/client/appointments?scope=upcoming';
  await page.route(upcoming, (r) => r.fulfill({ json: { items: past ? [] : [visit] } }));
  await page.route('**/v1/client/appointments/f046', (r) => r.fulfill({ json: updated }));
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  if (past) {
    await expect(page.getByText(t.visits.emptyUpcoming)).toBeVisible();
    await page.getByRole('tab', { name: visitCopy.pl.pastTab, exact: true }).click();
  }
  const row = page.getByRole('button', { name: /^10:00 / });
  await expect(row).toContainText(visit.staff.displayName);

  await row.click();
  return row;
}

for (const width of [320, 390]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true });
    test('can leave an empty move picker and decline cancellation', async ({ page }) => {
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.route('**/availability?*', (r) => r.fulfill({ json: { slots: [] } }));
      const row = await openVisits(page, visit);
      await button(t.visit.move).click();
      await expect(page.getByText(t.visit.noSlots)).toBeVisible();
      await button(t.visit.moveClose).click();
      await button(t.visit.cancel).click();
      await button(t.visit.cancelNo).click();
      await expect(button(t.visit.cancelYes)).toHaveCount(0);
      await button(t.visit.back).click();
      await expect(row).toBeVisible();
    });

    test('can retry a review after losing the connection', async ({ page }) => {
      let writes = 0;
      await page.route('**/v1/client/appointments/f046/review', (r) => {
        if (r.request().method() === 'GET')
          return r.fulfill({ json: { canReview: true, review: null } });
        if (++writes === 1) return r.abort('internetdisconnected');
        return r.fulfill({ json: { canReview: true, review: r.request().postDataJSON() } });
      });
      await openVisits(page, {
        ...visit,
        status: 'completed',
        date: '2026-11-30',
        start: '2026-11-30T09:00:00Z',
        end: '2026-11-30T09:45:00Z',
        canChange: false,
        canRate: true,
      });
      await page.getByRole('radio').last().click();
      const text = page.getByRole('textbox', { name: t.review.text });
      await text.fill('Bardzo polecam');
      await page.getByRole('button', { name: t.review.send, exact: true }).click();
      const review = page.getByRole('region', { name: t.review.title, exact: true });
      await expect(review.getByRole('alert')).toHaveText(t.error.network);
      await expect(text).toHaveValue('Bardzo polecam');
      await review.getByRole('button', { name: t.retry, exact: true }).click();
      await expect(review.getByRole('status')).toHaveText(t.review.thanks);
      await expect(page.getByText('Bardzo polecam', { exact: true })).toBeVisible();
      expect(writes).toBe(2);
    });

    for (const [field, updated, value] of [
      ['staff', { ...visit, staff: { id: 'ewa', displayName: 'Ewa Nowak' } }, 'Ewa Nowak'],
      ['service', { ...visit, service: { ...visit.service, name: 'Koloryzacja' } }, 'Koloryzacja'],
    ] as const) {
      test('keeps the salon’s updated ' + field + ' when returning offline', async ({ page }) => {
        const row = await openVisits(page, updated);
        await page.route('**/v1/client/appointments?scope=upcoming', (r) =>
          r.abort('internetdisconnected'),
        );
        await expect(page.getByText(value)).toBeVisible();
        await page.getByRole('button', { name: t.visit.back, exact: true }).click();
        await expect(row).toContainText(value);
        await expect(page.getByRole('alert')).toHaveText(t.error.network);
      });
    }
  });
}
