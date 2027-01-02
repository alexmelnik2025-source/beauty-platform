import { expect, test, type Page } from '@playwright/test';
import type { ClientAppointment } from '../../mobile-client/src/api';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { visitCardWords } from '../../mobile-client/src/screens/visitCardWords';
import { birthdayWords } from '../../mobile-client/src/screens/birthdayWords';
import { openClientTab, openVisitWishes } from './client-tabs';
import { expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const person = {
  id: 'i040',
  email: 'i040@example.com',
  locale: 'pl',
  receiveVisitSummary: true,
  birthday: null,
};
const url = '**/v1/client/appointments/i040';
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'i040'));
  const replies = {
    'public/locations?*': {
      items: [],
      languageCounts: {},
      specialtyCounts: {},
      openNowCount: 0,
      page: 1,
      pageSize: 50,
      total: 0,
      pageCount: 0,
    },
    'client/me': person,
    'client/me/contact': { email: person.email, name: null, phone: null },
    'client/me/summary': { completed: 0, salons: 0, firstVisitAt: null, spent: [] },
    'client/loyalty': { items: [] },
    'client/waitlist': { items: [] },
    'client/appointments?scope=*': { items: [] },
    'client/appointments/i040/photos': { items: [], deleteAfter: null },
    'client/appointments/i040/products': {
      currency: 'PLN',
      canChange: false,
      reservations: [],
      totalGrosze: 0,
      available: [],
    },
  };
  for (const [path, json] of Object.entries(replies))
    await page.route('**/v1/' + path, (r) => r.fulfill({ json }));
});

async function start(page: Page, tab: 'visits' | 'profile') {
  await page.goto(app.url);
  await openClientTab(page, tab);
  const sample = page.getByRole('tab', { selected: true }).first();
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expect.poll(size).toBeCloseTo(normal * 2, 1);
}

function appointment(past = false): ClientAppointment {
  const date = new Date(Date.now() + (past ? -1 : 1) * 86400000).toISOString().slice(0, 10);
  return {
    id: 'i040',
    date,
    time: '10:00',
    start: date + 'T10:00:00Z',
    end: date + 'T10:30:00Z',
    timezone: 'UTC',
    currency: 'PLN',
    status: past ? 'completed' : 'confirmed',
    discountGrosze: 0,
    service: { id: 'cut', name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 7000 },
    staff: { id: 'ola', displayName: 'Ola' },
    salon: {
      slug: 'studio',
      name: 'Studio',
      city: 'Warszawa',
      addressLine: 'Prosta 5',
      postalCode: '00-001',
      state: null,
      phone: null,
    },
    changeableUntil: date + 'T08:00:00Z',
    canChange: false,
    awaitingApproval: false,
    wishes: { mood: null, drink: null, note: null },
    wishQuestions: { mood: false, drinks: [], note: !past },
    canChangeWishes: !past,
    bookAgain: null,
    coupons: [],
    canRate: past,
  };
}
async function openVisit(page: Page, visit: ClientAppointment) {
  const past = visit.status === 'completed';
  await page.route('**/v1/client/appointments?scope=' + (past ? 'past' : 'upcoming'), (r) =>
    r.fulfill({ json: { items: [visit] } }),
  );
  await page.route(url, (r) => r.fulfill({ json: visit }));
  await start(page, 'visits');
  if (past) await page.getByRole('tab', { name: 'Minione' }).click();
  await page.getByRole('button', { name: /10:00 Strzyżenie, Studio/ }).click();
}

test('salon cancels during a wish edit: keep the note and show the actual visit status', async ({
  page,
}) => {
  const visit = appointment();
  await page.route(url + '/wishes', (r) => {
    visit.status = 'cancelled';
    visit.canChangeWishes = false;
    visit.wishQuestions.note = false;
    return r.fulfill({
      status: 409,
      json: { error: { code: 'TOO_LATE_TO_CHANGE', message: 'Too late' } },
    });
  });
  await openVisit(page, visit);
  await openVisitWishes(page);
  const note = page.getByRole('textbox', { name: t.wishStep.noteQ });
  await note.fill('Bez perfum');
  const words = visitCardWords.pl;
  const save = page.getByRole('button', { name: words.save, exact: true });
  await save.click();
  await expectFits(page.getByText(t.visit.cancelled, { exact: true }));
  await expect(note).toHaveValue('Bez perfum');
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: t.visit.back, exact: true }).click();
  await page.getByRole('button', { name: words.discard }).click();
  await expect(page.getByText(t.visits.status.cancelled, { exact: true })).toBeVisible();
});

test('salon stops collecting reviews: preserve rating and text', async ({ page }) => {
  await page.route(url + '/review', (r) =>
    r.request().method() === 'GET'
      ? r.fulfill({
          json: {
            canReview: true,
            reviewUntil: new Date(Date.now() + 86400000).toISOString(),
            review: null,
          },
        })
      : r.fulfill({
          status: 409,
          json: { error: { code: 'REVIEW_NOT_POSSIBLE', message: 'Reviews disabled' } },
        }),
  );
  await openVisit(page, appointment(true));
  const review = page.getByRole('region', { name: t.review.title });
  const four = review.getByRole('radio', { name: '4 z 5' });
  await four.click();
  await review.getByRole('textbox').fill('Bardzo dobrze');
  await review.getByRole('button', { name: 'Wyślij opinię' }).click();
  await expect(review.getByRole('alert')).toContainText(t.review.notPossible);
  await expect(four).toBeChecked();
  await expect(review.getByRole('textbox')).toHaveValue('Bardzo dobrze');
});

test('editing a birthday leaves a summary preference changed elsewhere alone', async ({ page }) => {
  const writes: unknown[] = [];
  await page.route('**/v1/client/me', (r) => {
    if (r.request().method() !== 'PATCH') return r.fallback();
    writes.push(r.request().postDataJSON());
    return r.fulfill({ json: { ...person, birthday: '03-12', receiveVisitSummary: false } });
  });
  await start(page, 'profile');
  await page.getByRole('tab', { name: t.bonuses.tab, exact: true }).click();
  const w = birthdayWords.pl;
  const row = page.getByRole('region', { name: w.title });
  await row.getByRole('button').click();
  await row.getByRole('textbox', { name: w.day }).fill('12');
  await row.getByRole('textbox', { name: w.month }).fill('3');
  await row.getByRole('button', { name: w.save }).click();
  await expect(row.getByText(w.saved)).toBeVisible();
  expect(writes).toEqual([{ birthday: '03-12' }]);
});

for (const change of ['cancelled', 'moved'] as const)
  test(`late visit details preserve the draft and show what changed: ${change}`, async ({
    page,
  }) => {
    const visit = appointment();
    await page.route('**/v1/client/appointments?scope=upcoming', (r) =>
      r.fulfill({ json: { items: [visit] } }),
    );
    const details = page.waitForRequest(/\/appointments\/i040$/);
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(url, async (r) => {
      await ready;
      await r.fulfill({
        json:
          change === 'moved'
            ? {
                ...visit,
                time: '14:30',
                start: visit.date + 'T14:30:00Z',
                end: visit.date + 'T15:00:00Z',
                wishes: { ...visit.wishes, note: 'Bez suszenia' },
              }
            : {
                ...visit,
                status: 'cancelled',
                canChangeWishes: false,
                wishQuestions: { ...visit.wishQuestions, note: false },
              },
      });
    });
    await start(page, 'visits');
    await page.getByRole('button', { name: /10:00 Strzyżenie, Studio/ }).click();
    await details;
    await openVisitWishes(page);
    const note = page.getByRole('textbox', { name: t.wishStep.noteQ });
    await note.fill('Bez perfum');
    release();
    if (change === 'moved') {
      await expectFits(page.getByText(/Bez suszenia/));
      await expect(page.getByText(/^14:30 · /)).toBeVisible();
      await expect(page.getByRole('status').filter({ hasText: '14:30' })).toBeVisible();
      await expect(note).toHaveValue('Bez perfum');
      await expect(
        page.getByRole('button', { name: visitCardWords.pl.save, exact: true }),
      ).toBeEnabled();
      return;
    }
    await expectFits(page.getByText(t.visit.cancelled, { exact: true }));
    await expect(note).toHaveValue('Bez perfum');
    await expect(
      page.getByRole('button', { name: visitCardWords.pl.save, exact: true }),
    ).toBeDisabled();
  });
