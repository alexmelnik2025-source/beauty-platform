import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { waitlistChanged } from '../../mobile-business/src/waitlist';
import { enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { chosenTime } from './new-visit';

const url = useAuditPreview();
const base = '**' + auditBase;
const date = '2027-01-15';
const staff = {
  id: 'staff',
  displayName: 'Kasia',
  active: true,
  serviceIds: ['cut'],
  sortOrder: 0,
};
const service = {
  id: 'cut',
  name: 'Cut',
  active: true,
  durationMinutes: 30,
  priceGrosze: 9000,
  staffIds: ['staff'],
  sortOrder: 0,
};
const client = { name: 'Anna Kowalska', phone: '+48600111222', email: 'anna@example.com' };
const entry = {
  ...client,
  id: 'anna',
  date,
  status: 'waiting',
  createdAt: date + 'T07:00:00Z',
  staffId: staff.id,
  staffName: staff.displayName,
  serviceId: service.id,
  serviceName: service.name,
};
const other = { ...entry, id: 'bob', name: 'Bob Brown', phone: null, email: 'bob@example.com' };
const slots = [10, 11].map((hour) => ({
  date,
  time: hour + ':00',
  start: date + 'T' + String(hour - 1).padStart(2, '0') + ':00:00Z',
  staffIds: [staff.id],
}));

async function target(button: Locator) {
  await expectAuditTextFits(button);
  const box = (await button.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(locale + ' ' + width + 'px at 130%', () => {
      test.use({ viewport: { width, height: 800 }, isMobile: true, locale });

      const t = DICTIONARIES[locale];
      const w = t.waitlist;
      const n = t.newVisit;
      test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(new Date(date + 'T08:00:00Z'));
        await installAuditSession(page, 'owner', { bookOutsideHours: false });

        await page.route(base + '/waitlist?*', (r) =>
          r.fulfill({ json: { from: date, items: [entry, other] } }),
        );
        await page.route(base + '/waitlist/bob/remove', (r) => r.abort('connectionreset'));
        await page.route(base + '/staff', (r) => r.fulfill({ json: [staff] }));
        await page.route(base + '/services', (r) => r.fulfill({ json: [service] }));
        await page.route('**/v1/organizations/org/customers?*', (r) => r.fulfill({ json: [] }));
        await page.goto(url());
        await page.getByTestId('calendar-summary-action').click();
        const summary = page.getByRole('button', { name: '2 · ' + t.day.waiting, exact: true });
        await target(summary);
        await summary.click();
        await enlargeText(page.getByText(client.name, { exact: true }), width);
      });

      const state = width === 320 ? 'left' : 'booked';
      test('blocks saving after the client has ' + state, async ({ page }) => {
        const items = state === 'left' ? [other] : [{ ...entry, status: 'booked' }, other];
        const writes: string[] = [];
        await page.route(base + '/appointments', (r) => {
          writes.push(r.request().url());
          return r.abort();
        });
        await page.route(base + '/availability?*', (r) =>
          r.fulfill({ json: { durationMinutes: 30, slots } }),
        );
        await page
          .getByRole('button', { name: fill(w.bookFor, { name: client.name }), exact: true })
          .click();
        await page.getByRole('button', { name: '10:00', exact: true }).click();
        await page.route(base + '/waitlist?*', (r) => r.fulfill({ json: { from: date, items } }));
        await page.getByRole('button', { name: new RegExp('^' + n.save) }).click();
        const alert = page.getByRole('alert').filter({ hasText: waitlistChanged[locale] });
        await expectAuditTextFits(alert);
        await expect(page.getByLabel(n.name, { exact: true })).toHaveValue(client.name);
        expect(writes).toEqual([]);
      });

      test('removal error, time conflict and lost booking response', async ({ page }) => {
        const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
        const writes: string[] = [];
        await page.route(base + '/availability?*', (r) =>
          r.fulfill({
            json: { durationMinutes: 30, slots: writes.length ? slots.slice(1) : slots },
          }),
        );
        await page.route(base + '/appointments', (r) => {
          const body = r.request().postDataJSON();
          writes.push(body.start);
          if (writes.length === 1)
            return r.fulfill({
              status: 409,
              json: { error: { code: 'SLOT_TAKEN', message: 'Conflict' } },
            });
          return r.abort('connectionreset');
        });
        const remove = button(w.remove + ': ' + other.name);
        await target(remove);
        await remove.click();
        const confirm = button(w.removeYes);
        await target(confirm);
        await confirm.click();
        const card = confirm.locator('../..');
        await expect(card).toContainText(other.name);
        await expect(card).not.toContainText(client.name);
        await expect(card.getByRole('alert')).toHaveText(t.error.network);
        await button(w.removeNo).click();
        const book = button(fill(w.bookFor, { name: client.name }));
        await target(book);
        await book.click();
        const ten = button('10:00');
        await target(ten);
        await ten.click();
        const save = button(new RegExp('^' + n.save));
        await target(save);
        const doublePress = () =>
          save.evaluate((el: HTMLElement) => {
            el.click();
            el.click();
          });
        await doublePress();
        const time = page.getByRole('group', { name: n.time, exact: true });
        await expect(time).toHaveAccessibleDescription('! ' + n.problem.taken);
        await expect(time.getByRole('alert')).toBeInViewport({ ratio: 1 });
        await expect(ten).toHaveCount(0);
        expect(writes).toEqual([slots[0]!.start]);
        for (const key of ['name', 'phone', 'email'] as const)
          await expect(page.getByLabel(n[key], { exact: true })).toHaveValue(client[key]);
        await button('11:00').click();
        await expect(time).toHaveAttribute('aria-invalid', 'false');
        await doublePress();
        await expect(page.getByTestId('offline-banner')).toContainText(t.offline.title);
        await expect(chosenTime(page, n, '11:00')).toBeVisible();
        const visit = {
          id: 'saved',
          date,
          time: '11:00',
          start: slots[1]!.start,
          end: date + 'T10:30:00Z',
          staff,
          service,
          customer: { ...client, id: 'client' },
          note: null,
          paidAt: null,
          paymentMethod: null,
          status: 'confirmed',
          source: 'manual',
          durationMinutes: 30,
          priceGrosze: 9000,
        };
        await page.route(base + '/waitlist?*', (r) =>
          r.fulfill({ json: { from: date, items: [other] } }),
        );
        await page.route(base + '/calendar?*', (r) =>
          r.fulfill({
            json: {
              from: date,
              location: { timezone: 'Europe/Warsaw' },
              staff: [],
              appointments: [visit],
              timeOff: [],
              blocks: [],
            },
          }),
        );
        await page.route(base + '/appointments/saved', (r) => r.fulfill({ json: visit }));
        await Promise.all([page.waitForRequest(base + '/appointments/saved'), save.click()]);
        await expect(page.getByRole('heading', { name: n.title })).toHaveCount(0);
        expect(writes).toEqual(slots.map((s) => s.start));
      });
    });
  }
}
