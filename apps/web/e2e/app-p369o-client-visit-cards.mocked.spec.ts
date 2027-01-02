import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import type { ClientAppointment, Slot } from '../../mobile-client/src/api';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { visitCardWords } from '../../mobile-client/src/screens/visitCardWords';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { openClientTab, openVisitWishes } from './client-tabs';
import { serveApp } from './mobile-app';

const salon = {
  slug: 'studio-o',
  name: 'Studio O',
  addressLine: 'Prosta 1',
  city: 'Warszawa',
  postalCode: '00-001',
  state: null,
  phone: null,
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
};
const upcoming: ClientAppointment = {
  id: 'next',
  salon,
  timezone: salon.timezone,
  currency: salon.currency,
  staff: { id: 'ola', displayName: 'Ola' },
  service: { id: 'cut', name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 7000 },
  status: 'confirmed',
  date: '2027-01-08',
  time: '10:00',
  start: '2027-01-08T09:00:00Z',
  end: '2027-01-08T09:30:00Z',
  changeableUntil: '2027-01-07T09:00:00Z',
  canChange: true,
  awaitingApproval: false,
  wishQuestions: { mood: true, drinks: ['tea'], note: true },
  canChangeWishes: true,
  wishes: { mood: null, drink: 'tea', note: null },
  coupons: [],
  discountGrosze: 0,
  canRate: false,
  bookAgain: null,
};
const past: ClientAppointment = {
  ...upcoming,
  id: 'previous',
  status: 'completed',
  canChange: false,
  canChangeWishes: false,
  date: '2026-12-10',
  time: '14:00',
  start: '2026-12-10T13:00:00Z',
  end: '2026-12-10T13:30:00Z',
  changeableUntil: '2026-12-09T13:00:00Z',
  staff: { id: 'ewa', displayName: 'Ewa' },
  service: { ...upcoming.service, id: 'style', name: 'Modelowanie' },
  bookAgain: { slug: salon.slug, serviceId: 'style', staffId: 'ewa' },
};
const slot: Slot = {
  date: '2027-01-09',
  time: '12:30',
  start: '2027-01-09T11:30:00Z',
  staffIds: [upcoming.staff.id],
  discountPercent: null,
};
const client = '**/v1/client/';
const location = '**/v1/public/locations/' + salon.slug;
const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });
const fail = (route: Route) =>
  route.fulfill({ status: 500, json: { error: { code: 'INTERNAL_ERROR' } } });

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function twice(target: Locator) {
  await expectFits(target);
  await expect(target).toBeEnabled();
  await target.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
}

async function openVisits(page: Page) {
  await page.clock.setFixedTime(new Date('2027-01-04T09:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'p369o'));
  const reply = (path: string, json: unknown) =>
    page.route(client + path, (route) => route.fulfill({ json }));
  await reply('me', { email: 'visit@example.test', locale: 'pl' });
  await reply('me/contact', { name: null, phone: null });
  await reply('me/summary', { completed: 1, salons: 1, firstVisitAt: past.start, spent: [] });
  await reply('waitlist', { items: [] });
  await reply('appointments?scope=past', { items: [past] });
  let current = upcoming;
  await page.route(client + 'appointments?scope=upcoming', (route) =>
    route.fulfill({ json: { items: current.status === 'confirmed' ? [current] : [] } }),
  );
  await page.route(client + 'appointments/next', (route) => route.fulfill({ json: current }));
  await reply('appointments/previous', past);
  await reply('appointments/previous/review', { canReview: false, review: null });
  await reply('appointments/*/photos', { items: [], deleteAfter: null });
  await reply('appointments/*/coupons', { applied: [], available: [], tier: null });
  await reply('appointments/*/products', {
    canChange: false,
    currency: salon.currency,
    reservations: [],
    available: [],
    totalGrosze: 0,
  });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await enlargeText(page.getByRole('heading', { name: t.visits.title, exact: true }));
  await expectFits(button(page, '10:00 Strzyżenie, Studio O'));
  return (changes: Partial<ClientAppointment>) => (current = { ...current, ...changes });
}

test('revised wishes survive a move and only the rescheduled visit is cancelled', async ({
  page,
}) => {
  const update = await openVisits(page);
  const base = client + 'appointments/next/';
  const notes: unknown[] = [];
  await page.route(base + 'wishes', (route) => {
    const wishes = route.request().postDataJSON();
    notes.push(wishes);
    if (notes.length === 1) return route.abort('internetdisconnected');
    if (notes.length === 2) return fail(route);
    return route.fulfill({ json: update({ wishes }) });
  });
  await button(page, '10:00 Strzyżenie, Studio O').click();
  await openVisitWishes(page);
  const note = page.getByRole('textbox', { name: t.wishStep.noteQ });
  const save = button(page, visitCardWords.pl.save);
  const draft = { mood: 'quiet', drink: 'tea', note: 'Bez perfum' };
  const revised = { ...draft, note: 'Bez perfum i lakieru' };
  await button(page, '🤫 ' + t.wishStep.mood.quiet).click();
  await note.fill(draft.note);
  await twice(save);
  await expect(page.getByRole('alert')).toHaveText(t.error.network);
  await twice(button(page, t.retry));
  await expect(page.getByRole('alert')).toHaveText(t.error.generic);
  await expect(note).toHaveValue(draft.note);
  await note.fill(revised.note);
  await twice(save);
  await expect(page.getByRole('status')).toContainText(t.wishStep.saved);
  expect(notes).toEqual([draft, draft, revised]);

  const changes: string[] = [];
  await page.route(location + '/availability?*', (route) =>
    route.fulfill({ json: { slots: [slot] } }),
  );
  await page.route(base + 'reschedule', (route) => {
    changes.push('move');
    expect(route.request().postDataJSON()).toEqual({ start: slot.start });
    return route.fulfill({
      json: update({
        date: slot.date,
        time: slot.time,
        start: slot.start,
        end: '2027-01-09T12:00:00Z',
      }),
    });
  });
  await button(page, t.visit.move).click();
  await button(page, slot.time).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText(slot.time);
  await twice(button(dialog, t.visit.moveYes));
  await expect(page.getByRole('status').filter({ hasText: t.visit.moved })).toBeVisible();
  await button(page, t.visit.back).click();
  await button(page, '12:30 Strzyżenie, Studio O').click();
  await openVisitWishes(page);
  await expect(note).toHaveValue(revised.note);
  await button(page, t.visit.back).click();
  await page.route(base + 'cancel', (route) => {
    changes.push('cancel');
    return route.fulfill({
      json: update({ status: 'cancelled', canChange: false, canChangeWishes: false }),
    });
  });
  await button(page, t.visit.cancel).click();
  await expect(dialog).toContainText(slot.time);
  await twice(button(dialog, t.visit.cancelYes));
  await expect(page.getByRole('status').filter({ hasText: t.visit.cancelled })).toBeVisible();
  await expect(button(page, t.visit.move)).toHaveCount(0);
  await expect(button(page, t.visit.cancel)).toHaveCount(0);
  expect(changes).toEqual(['move', 'cancel']);
});

test('rebooking from history keeps the past service and specialist through failed salon loads', async ({
  page,
}) => {
  await openVisits(page);
  await page.getByRole('tab', { name: visitCopy.pl.pastTab, exact: true }).click();
  await button(page, '14:00 Modelowanie, Studio O').click();
  await expectFits(button(page, t.visit.bookAgain));
  await expect(button(page, t.visit.move)).toHaveCount(0);
  await expect(button(page, t.visit.cancel)).toHaveCount(0);

  let loads = 0;
  await page.route(location, (route) => {
    loads++;
    if (loads === 1) return route.abort('internetdisconnected');
    if (loads === 2) return fail(route);
    return route.fulfill({
      json: {
        ...salon,
        categories: [],
        services: [upcoming, past].map(({ service }) => ({
          ...service,
          priceFromGrosze: service.priceGrosze,
          priceToGrosze: service.priceGrosze,
        })),
        staff: [upcoming, past].map(({ staff }) => ({
          ...staff,
          serviceIds: [upcoming.service.id, past.service.id],
          languages: [],
          specialties: [],
          prices: [],
        })),
      },
    });
  });
  const queries: URLSearchParams[] = [];
  await page.route(location + '/availability?*', (route) => {
    queries.push(new URL(route.request().url()).searchParams);
    return route.fulfill({ json: { slots: [{ ...slot, staffIds: [past.staff.id] }] } });
  });

  await twice(button(page, t.visit.bookAgain));
  for (const error of [t.error.network, t.error.generic]) {
    await expect(page.getByRole('alert')).toHaveText(error);
    await expectFits(page.getByRole('alert'));
    expect(queries).toHaveLength(0);
    await twice(button(page, t.retry));
  }
  await expectFits(page.getByRole('heading', { name: t.book.pickTime, exact: true }));
  await expectFits(button(page, slot.time));
  expect(loads).toBe(3);
  expect(queries.map((query) => [query.get('serviceId'), query.get('staffId')])).toEqual([
    [past.service.id, past.staff.id],
  ]);
});
