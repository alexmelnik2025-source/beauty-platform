import { refreshCalendarDay } from './calendar-day-navigation';
import { expect, test, type Page, type Route } from '@playwright/test';
import { EventEmitter, once } from 'node:events';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { serveApp } from './mobile-app';

const guard = '**' + auditBase + '/cancellation-guard';
const customers = '**/v1/organizations/org/customers';
const customer = { id: 'ola', name: 'Ola Kowalska', phone: null, email: null };
const date = '2026-12-01';
const waitlist = '**' + auditBase + '/waitlist?*';
const waiting = {
  id: 'waiting-ola',
  date,
  name: customer.name,
  email: 'ola.kowalska@example.com',
  phone: null,
  createdAt: date + 'T09:00:00Z',
  notifiedAt: null,
  status: 'waiting',
  autoBook: true,
  serviceId: 'cut',
  serviceName: 'Cut',
  staffId: null,
  staffName: null,
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const reply = (page: Page, path: string, json: unknown) =>
  page.route(path, (route) => route.fulfill({ json }));

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });

async function openSalon(page: Page) {
  await Promise.all([page.waitForResponse('**/locations'), page.goto(app.url)]);
}

for (const lang of ['pl', 'en'] as const) {
  test.describe(lang, () => {
    test.use({ locale: lang });
    const t = DICTIONARIES[lang];

    test('a rejected personal rule keeps the last saved choice and reports the error in the card', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      await reply(page, customers + '?*', [customer]);
      await reply(page, customers + '/ola', {
        ...customer,
        tags: [],
        note: null,
        summary: {},
        visits: [],
        products: { purchases: [], totals: [] },
      });
      const state = { rule: 'salon', enabled: true, reasons: [], history: [], flagged: false };
      await reply(page, guard + '/clients/ola', state);
      const writes: string[] = [];
      await page.route(guard + '/clients/ola/rule', (route) => {
        const rule = route.request().postDataJSON().rule;
        writes.push(rule);
        if (writes.length % 2 === 1) return route.fulfill({ status: 409, json: {} });
        state.rule = rule;
        return route.fulfill({ json: state });
      });
      await openSalon(page);
      await page.getByRole('tab', { name: t.clients.open }).click();
      await button(page, t.clients.card + ': ' + customer.name).click();
      await button(page, t.navigation.more).click();
      const picker = button(page, t.clients.guard.rulesTitle);
      await picker.click();
      const group = page.getByRole('radiogroup', { name: t.clients.guard.rulesTitle });
      const labels = t.clients.guard.rules;
      const radio = (rule: keyof typeof labels) =>
        group.getByRole('radio', { name: labels[rule], exact: true });
      await scaleAuditText(page, radio('salon'));
      let saved: keyof typeof labels = 'salon';
      for (const rule of ['trusted', 'prepay', 'approval', 'phone_only', 'salon'] as const) {
        await expectAuditTextFits(radio(rule));
        await Promise.all([page.waitForResponse(guard + '/clients/ola/rule'), radio(rule).click()]);
        await expect(group.locator('..').getByRole('alert')).toHaveText(t.error.generic);
        await Promise.all([
          expect(radio(saved)).toBeChecked(),
          expect(radio(rule)).not.toBeChecked(),
        ]);
        await Promise.all([page.waitForResponse(guard + '/clients/ola/rule'), radio(rule).click()]);
        await expect(picker).toHaveAttribute('aria-expanded', 'false');
        await picker.click();
        await expect(radio(rule)).toBeChecked();
        saved = rule;
      }
      expect(writes).toEqual(
        ['trusted', 'prepay', 'approval', 'phone_only', 'salon'].flatMap((rule) => [rule, rule]),
      );
    });

    test('denied booking hides contacts even when an older refresh finishes afterwards', async ({
      page,
    }) => {
      await installAuditSession(page, 'manager');
      await page.clock.setFixedTime(new Date(date + 'T10:00:00Z'));
      const list = { from: date, items: [waiting] };
      await reply(page, waitlist, list);
      await openSalon(page);
      await page.getByTestId('calendar-summary-action').click();
      await page.getByRole('button', { name: new RegExp(t.day.waiting + '$') }).click();
      const clientName = page.getByText(customer.name, { exact: true });
      await scaleAuditText(page, clientName);
      await expect(page.getByText(t.waitlist.automaticBooking, { exact: true })).toHaveCount(0);
      const book = button(page, fill(t.waitlist.bookFor, { name: customer.name }));
      await expectAuditTextFits(book);
      const reads: Route[] = [];
      const intercepted = new EventEmitter();
      await page.route(waitlist, (route) => {
        reads.push(route);
        intercepted.emit('read');
      });
      await Promise.all([once(intercepted, 'read'), refreshCalendarDay(page)]);
      expect(reads).toHaveLength(1);
      await Promise.all([
        once(intercepted, 'read'),
        book.evaluate((el: HTMLElement) => {
          el.click();
          el.click();
        }),
      ]);
      expect(reads).toHaveLength(2);
      await expect(book).toBeDisabled();
      await reads[1]!.fulfill({ status: 403, json: {} });
      const panel = page.getByLabel(t.waitlist.title, { exact: true });
      await expect(panel.getByRole('status')).toHaveText(t.error.generic);
      await expect(book).toHaveCount(0);
      const response = reads[0]!.request().response();
      await reads[0]!.fulfill({ json: list });
      // The denial may already have aborted this older request.
      await (await response)?.finished();
      await expect(clientName).toHaveCount(0);
      await expect(button(page, waiting.email)).toHaveCount(0);
      await reply(page, waitlist, { from: date, items: [] });
      await button(page, t.day.refresh + ': ' + t.waitlist.title).click();
      await expect(panel.getByRole('heading')).toHaveText(t.waitlist.title + ' (0)');
      expect(reads).toHaveLength(2);
    });

    test('staff with a settings grant sees personal restrictions while salon protection is off', async ({
      page,
    }) => {
      await installAuditSession(page, 'staff', { manageSettings: true });
      const settings = {
        enabled: false,
        maxChanges: null,
        windowHours: 720,
        lateCancelMinutes: null,
        maxNoShows: 2,
        action: 'approval',
        version: 1,
      };
      await reply(page, guard, settings);
      await reply(page, guard + '/clients', {
        currency: 'PLN',
        items: [
          {
            customerId: customer.id,
            name: customer.name,
            rule: 'phone_only',
            reasons: [],
            noShowAmountGrosze: 0,
          },
        ],
      });
      await openSalon(page);
      await page.getByRole('tab', { name: t.navigation.more }).click();
      await expect(button(page, t.waitlist.title)).toHaveCount(0);
      await button(page, t.guard.open).click();
      await expect(page.getByText(t.clients.guard.rules.phone_only, { exact: true })).toBeVisible();
      await expect(page.getByText(t.guard.offList)).toHaveCount(0);
      await button(page, t.guard.back).click();
      // The menu still has the old grant. A fresh server read denies access.
      await page.route(guard + '/clients', (route) => route.fulfill({ status: 403, json: {} }));
      await button(page, t.guard.open).click();
      await expect(page.getByRole('alert')).toHaveText(t.error.generic);
      await expect(page.getByText(customer.name, { exact: true })).toHaveCount(0);
      await expect(button(page, t.guard.turnOn)).toHaveCount(0);
    });
  });
}

test('a late personal rule response cannot replace the selection in another client card', async ({
  page,
}) => {
  const t = DICTIONARIES.pl;
  const other = { ...customer, id: 'ewa', name: 'Ewa Nowak' };
  await installAuditSession(page, 'owner');
  await reply(page, customers + '?*', [customer, other]);
  for (const person of [customer, other]) {
    await reply(page, customers + '/' + person.id, {
      ...person,
      tags: [],
      note: null,
      summary: {},
      visits: [],
      products: { purchases: [], totals: [] },
    });
    await reply(page, guard + '/clients/' + person.id, {
      rule: person === customer ? 'salon' : 'approval',
      enabled: true,
      reasons: [],
      history: [],
      flagged: false,
    });
  }
  let pending: Route | undefined;
  await page.route(guard + '/clients/ola/rule', (route) => {
    pending = route;
  });
  await openSalon(page);
  await page.getByRole('tab', { name: t.clients.open }).click();
  async function openRules(name: string) {
    await button(page, t.clients.card + ': ' + name).click();
    await button(page, t.navigation.more).click();
    await button(page, t.clients.guard.rulesTitle).click();
  }
  await openRules(customer.name);
  const radio = (label: string) => page.getByRole('radio', { name: label, exact: true });
  await radio(t.clients.guard.rules.trusted).click();
  await expect.poll(() => Boolean(pending)).toBe(true);
  await button(page, t.clients.back).click();
  await openRules(other.name);
  await expect(radio(t.clients.guard.rules.approval)).toBeChecked();
  const finished = page.waitForEvent(
    'requestfinished',
    (request) => request === pending!.request(),
  );
  await pending!.fulfill({
    json: { rule: 'trusted', enabled: true, flagged: false, reasons: [], history: [] },
  });
  await finished;
  await expect(radio(t.clients.guard.rules.approval)).toBeChecked();
  await expect(radio(t.clients.guard.rules.trusted)).not.toBeChecked();
});
