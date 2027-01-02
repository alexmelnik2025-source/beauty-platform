import { openClientTab } from './client-tabs';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import type { ClientAppointment, Slot } from '../../mobile-client/src/api';
import { formatDay } from '../../mobile-client/src/format';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const visit: ClientAppointment = {
  id: 'iv-visit',
  date: '2027-01-15',
  time: '10:00',
  start: '2027-01-15T09:00:00Z',
  end: '2027-01-15T09:45:00Z',
  salon: {
    name: 'Studio IV',
    slug: 'studio-iv',
    addressLine: '',
    postalCode: '',
    state: null,
    city: '',
    phone: null,
  },
  service: { id: 'cut', name: 'Strzyżenie z konsultacją', priceGrosze: 8000, durationMinutes: 45 },
  staff: { id: 'ola', displayName: 'Ola' },
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  status: 'confirmed',
  awaitingApproval: false,
  canChange: true,
  changeableUntil: '2027-01-14T09:00:00Z',
  canChangeWishes: false,
  wishes: { mood: null, drink: null, note: null },
  wishQuestions: { mood: false, drinks: [], note: false },
  coupons: [],
  discountGrosze: 0,
  canRate: false,
  bookAgain: null,
};
const slot: Slot = {
  date: visit.date,
  time: '11:00',
  start: '2027-01-15T10:00:00Z',
  staffIds: [visit.staff.id],
  discountPercent: null,
};
const appointments = '**/v1/client/appointments';
const card = appointments + '/' + visit.id;
const emptyProducts = {
  currency: 'PLN',
  canChange: false,
  reservations: [],
  available: [],
  totalGrosze: 0,
};
const button = (where: Page | Locator, name: string) =>
  where.getByRole('button', { name, exact: true });
const reply = (page: Page, path: string, json: unknown) =>
  page.route(path, (route) => route.fulfill({ json }));

async function expectTarget(control: Locator) {
  await expectFits(control);
  const box = await control.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({
  viewport: { width: 320, height: 844 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
});
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-10T09:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'iv-session'));
  await reply(page, '**/v1/client/me', { id: 'iv', email: 'iv@example.test', locale: 'pl' });
  await reply(page, '**/v1/client/waitlist', { items: [] });
  await reply(page, '**/v1/client/me/summary', {
    completed: 0,
    salons: 0,
    spent: [],
    firstVisitAt: null,
  });
});

for (const action of ['move', 'cancel'] as const) {
  test(
    action + ' keeps the confirmation when the server is still processing the first request',
    async ({ page }) => {
      const moved = { ...visit, time: slot.time, start: slot.start, end: '2027-01-15T10:45:00Z' };
      const cancelled = { ...visit, status: 'cancelled', canChange: false };
      await reply(page, appointments + '?scope=upcoming', { items: [visit] });
      await reply(page, appointments + '?scope=past', { items: [] });
      await reply(page, card, visit);
      await reply(page, card + '/photos', { items: [] });
      await reply(page, card + '/products', emptyProducts);
      await reply(page, card + '/coupons', { available: [], applied: [] });
      const taken = { ...slot, time: '12:00', start: '2027-01-15T11:00:00Z' };
      await reply(page, '**/availability?*', { slots: [slot] });
      await page.route(
        '**/availability?*',
        (route) => route.fulfill({ json: { slots: [taken] } }),
        { times: 1 },
      );
      const requests: Route[] = [];
      await page.route(card + (action === 'move' ? '/reschedule' : '/cancel'), (route) => {
        requests.push(route);
      });
      await page.goto(app.url);
      await openClientTab(page, 'visits');
      await enlargeText(page.getByRole('heading', { name: t.visits.title, exact: true }));
      await button(page, visit.time + ' ' + visit.service.name + ', ' + visit.salon.name).click();
      await button(page, t.visit[action]).click();
      if (action === 'move') {
        const picker = page.getByRole('region', { name: t.visit.moveTitle });
        await button(picker, taken.time).click();
        // A definite refusal belongs to the slot picker. A fresh choice clears it.
        await button(page.getByRole('alertdialog'), t.visit.moveYes).click();
        await expect.poll(() => requests.length).toBe(1);
        const rejected = requests.shift()!;
        await rejected.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN' } } });
        await expect(picker.getByRole('alert')).toHaveText(t.visit.slotTaken);
        await expect(button(picker, taken.time)).toHaveCount(0);
        await button(picker, slot.time).click();
        await expect(picker.getByRole('alert')).toHaveCount(0);
      }
      const dialog = page.getByRole('alertdialog', { name: t.visit[action] });
      const yes = button(dialog, action === 'move' ? t.visit.moveYes : t.visit.cancelYes);
      const confirmation = fill(action === 'move' ? t.visit.moveAsk : t.visit.cancelAsk, {
        day: formatDay(visit.date, 'pl'),
        time: action === 'move' ? slot.time : visit.time,
      });
      await expectTarget(yes);
      const doubleTap = (control: Locator) =>
        control.evaluate((el: HTMLElement) => {
          el.click();
          el.click();
        });
      await doubleTap(yes);
      await expect(yes).toBeDisabled();
      await expect.poll(() => requests.length).toBe(1);
      await requests[0]!.abort('connectionreset');
      await expect(dialog.getByRole('alert')).toHaveText(t.error.network);

      const retry = button(dialog, t.retry);
      await doubleTap(retry);
      await expect.poll(() => requests.length).toBe(2);
      await requests[1]!.fulfill({ status: 409, json: { error: { code: 'REQUEST_IN_PROGRESS' } } });
      await expectTarget(retry);
      await expect(dialog.getByRole('alert')).toHaveText(t.loading);
      await expect(dialog).toContainText(confirmation);
      if (action === 'move')
        await expect(button(page, slot.time)).toHaveAttribute('aria-pressed', 'true');
      await doubleTap(retry);
      await expect.poll(() => requests.length).toBe(3);
      const key = await requests[0]!.request().headerValue('idempotency-key');
      expect(key).toBeTruthy();
      for (const route of requests) {
        expect(await route.request().headerValue('idempotency-key')).toBe(key);
        expect(route.request().postDataJSON()).toEqual(
          action === 'move' ? { start: slot.start } : {},
        );
      }
      await requests[2]!.fulfill({ json: action === 'move' ? moved : cancelled });
      await expect(page.getByRole('status')).toHaveText(
        action === 'move' ? t.visit.moved : t.visit.cancelled,
      );
      await expect(dialog).toHaveCount(0);
    },
  );
}

test('history loads purchases only on opening a visit, and filters across the entire list', async ({
  page,
}) => {
  const other = { ...visit.salon, name: 'Drugi salon', slug: 'studio-two' };
  const history = Array.from({ length: 50 }, (_, i) => {
    const date = new Date(Date.UTC(2027, 0, 9 - i)).toISOString().slice(0, 10);
    return {
      ...visit,
      id: 'past-' + i,
      status: 'completed',
      canChange: false,
      date,
      start: date + 'T09:00:00Z',
      end: date + 'T09:45:00Z',
      salon: i === 49 ? other : visit.salon,
      service: { ...visit.service, name: 'Wizyta ' + i },
    };
  });
  const upcoming = page.getByRole('tab', { name: t.visits.upcoming });
  const past = page.getByRole('tab', { name: 'Minione' });
  await reply(page, appointments + '?scope=upcoming', { items: [] });
  await reply(page, appointments + '?scope=past', { items: history });
  const reads: string[] = [];
  await page.route(appointments + '/*/products', (route) => {
    reads.push(new URL(route.request().url()).pathname);
    return route.fulfill({ json: emptyProducts });
  });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await enlargeText(page.getByRole('heading', { name: t.visits.title, exact: true }));
  await expectFits(page.getByText(t.visits.emptyUpcoming, { exact: true }));
  await expectTarget(past);
  await past.click();
  const rows = page.getByRole('button', { name: /^10:00 Wizyta / });
  const more = button(page, t.catalog.more);
  await expect(rows).toHaveCount(20);
  await expect(rows.first()).toContainText('Wizyta 0');
  await expectTarget(more);
  expect(reads).toEqual([]);
  await more.click();
  await expect(rows).toHaveCount(40);
  expect(reads).toEqual([]);
  await more.click();
  await expect(rows).toHaveCount(50);
  expect(reads).toEqual([]);

  await expect(more).toHaveCount(0);
  await expect(rows.last()).toContainText('Wizyta 49');
  await upcoming.click();
  await expectFits(page.getByText(t.visits.emptyUpcoming, { exact: true }));
  await past.click();
  await expect(rows).toHaveCount(20);
  const filter = button(page, other.name);
  await expectTarget(filter);
  await filter.click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Wizyta 49');
  await expect(more).toHaveCount(0);
  const last = appointments + '/past-49';
  await reply(page, last, history[49]);
  await reply(page, last + '/photos', { items: [] });
  await reply(page, last + '/products/used', { products: [] });
  await rows.first().click();
  await expect.poll(() => reads).toEqual(['/v1/client/appointments/past-49/products']);
});

test('offers and filters precede visits, all recent specialists scroll in one row at 200%', async ({
  page,
}) => {
  const history = Array.from({ length: 15 }, (_, i) => {
    const index = i % 5;
    const slug = ['a', 'b', 'c', 'd', 'a'][index]!;
    const date = '2026-12-' + String(i + 10);
    const staff = { id: String(index), displayName: ['Ola', 'Jan', 'Ewa', 'Ola', 'Adam'][index]! };
    return {
      ...visit,
      id: String(i),
      status: 'completed',
      date,
      start: date + 'T09:00:00Z',
      end: date + 'T09:45:00Z',
      staff,
      salon: { ...visit.salon, slug, name: 'Salon ' + slug },
      bookAgain: { slug, staffId: staff.id, serviceId: visit.service.id },
    };
  });
  await reply(page, appointments + '?scope=past', { items: history });
  await reply(page, appointments + '?scope=upcoming', { items: [visit] });
  await reply(page, '**/v1/client/waitlist', {
    items: [
      {
        id: 'slot',
        salon: visit.salon,
        date: visit.date,
        serviceName: 'Kolor',
        staffName: null,
        windowFrom: null,
        windowTo: null,
        status: 'offered',
        offer: {
          date: visit.date,
          time: '12:00',
          expiresAt: '2027-01-15T08:15:00Z',
          durationMinutes: 30,
          staffName: 'Ola',
          needsPhone: false,
        },
      },
    ],
  });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  const heading = page.getByRole('heading', { name: t.visits.title, exact: true });
  await expect(heading).toBeVisible();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  const row = page.getByRole('region', { name: 'Zapisz ponownie' });
  const people = row.getByRole('button');
  await expect(people).toHaveCount(5);
  const upcoming = button(page, visit.time + ' ' + visit.service.name + ', ' + visit.salon.name);
  const above = async (first: Locator, second: Locator) => {
    await expect(first).toBeVisible();
    await expect(second).toBeVisible();
    const box = (await first.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual((await second.boundingBox())!.y);
  };
  await above(button(page, 'Potwierdź'), upcoming);
  await above(upcoming, row);
  const labels = ['Adam', 'Ola, Salon d', 'Ewa', 'Jan', 'Ola, Salon a'];
  await expect(row.getByText(/^Salon /)).toHaveCount(2);
  const boxes = await people.evaluateAll((nodes) =>
    nodes.map((el) => el.getBoundingClientRect().toJSON()),
  );
  expect(new Set(boxes.map((box) => box.top)).size).toBe(1);
  expect(boxes[4].left).toBeGreaterThan(320);
  for (const [i, staff] of labels.entries()) {
    const person = people.nth(i);
    await expect(person).toHaveAccessibleName(fill(t.visits.bookWith, { staff }));
    await person.scrollIntoViewIfNeeded();
    await expect(person).toBeInViewport({ ratio: 0.99 });
    await expectTarget(person);
  }
  await page.getByRole('tab', { name: 'Minione' }).click();
  const filter = page.getByRole('group', { name: t.visits.salonFilter });
  const visits = page.getByRole('button', { name: /^10:00 Strzyżenie/ });
  await expect(visits).toHaveCount(15);
  await above(filter, visits.first());
  await button(filter, 'Salon a').click();
  await expect(visits).toHaveCount(6);
});
