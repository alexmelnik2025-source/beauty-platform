import { openClientTab } from './client-tabs';
import { expect, test, type Page, type Route } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const salon = {
  slug: 'salon-it',
  name: 'Salon fryzjerski ' + 'Aleksandra'.repeat(7),
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  addressLine: '',
  postalCode: '',
  city: 'Warszawa',
  photos: [],
  categories: [],
  staff: [],
  services: [],
  languages: [],
  openingHours: [],
  todayHours: { date: '2026-12-03', intervals: [] },
};
const service = {
  id: 'cut',
  name: 'Konsultacja i ' + 'pielęgnacja'.repeat(7),
  durationMinutes: 45,
  priceGrosze: 9000,
  priceFromGrosze: 9000,
  priceToGrosze: 9000,
  categoryId: null,
};
const base = '**/v1/public/locations/' + salon.slug;
const empty = {
  enabled: true,
  count: 0,
  average: null,
  stars: [0, 0, 0, 0, 0],
  staff: [],
  items: [],
  nextBefore: null,
};

async function reply(page: Page, path: string, json: unknown) {
  await page.route(path, (route) => route.fulfill({ json }));
}

test.beforeEach(async ({ page }) => {
  await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
  await reply(page, base + '/free-today', { staffIds: [] });
});

test('retry opens an empty salon and announces that there are no reviews', async ({ page }) => {
  let salonReads = 0;
  await page.route(base, (route) =>
    ++salonReads === 1 ? route.abort() : route.fulfill({ json: salon }),
  );
  await reply(page, base + '/reviews*', empty);
  await page.goto(app.url + '/pl/b/' + salon.slug);
  await expect(page.getByRole('alert')).toHaveText(pl.error.network);
  await page.getByRole('button', { name: pl.retry }).click();
  const heading = page.getByRole('heading', { name: salon.name, exact: true });
  await enlargeText(heading);
  await expectFits(heading);
  await expectFits(page.getByText(pl.salon.noServices));
  await page.getByRole('tab', { name: pl.salon.about, exact: true }).click();
  await expect(page.getByRole('heading', { name: pl.salon.hours })).toBeVisible();
  await expect(page.getByRole('img')).toHaveCount(0);
  const reviews = page.getByRole('region', { name: pl.salonReviews.title });
  await expect(reviews.getByRole('status')).toHaveText(pl.salonReviews.empty);
  await expect(reviews).toHaveText(pl.salonReviews.empty);
  await expect(reviews.getByRole('button')).toHaveCount(0);
  expect(salonReads).toBe(2);
});

test('service details fit and overlapping review pages stop at an earlier cursor', async ({
  page,
}) => {
  await reply(page, base, { ...salon, services: [service] });
  const first = {
    id: 'one',
    rating: 5,
    text: 'Pierwsza opinia',
    createdAt: '2026-12-03T10:00:00Z',
    staffId: 'ola',
    staffName: 'Ola',
    serviceName: service.name,
    reply: null,
    repliedAt: null,
  };
  const second = { ...first, id: 'two', text: 'Druga opinia', createdAt: '2026-12-02T10:00:00Z' };
  const last = { ...first, id: 'three', text: 'Trzecia opinia', createdAt: '2026-12-01T10:00:00Z' };
  const cursors: (string | null)[] = [];
  let release!: (route: Route) => void;
  const delayed = new Promise<Route>((resolve) => {
    release = resolve;
  });
  await page.route(base + '/reviews*', (route) => {
    const cursor = new URL(route.request().url()).searchParams.get('before');
    cursors.push(cursor);
    if (cursor === 'B' && cursors.length === 3) return release(route);
    const items =
      cursor === 'B' ? [second, last, last] : cursor === 'A' ? [first, second] : [first];
    return route.fulfill({
      json: {
        ...empty,
        count: 3,
        average: 5,
        stars: [0, 0, 0, 0, 3],
        items,
        nextBefore: cursor === 'A' ? 'B' : 'A',
      },
    });
  });
  await page.goto(app.url + '/pl/b/' + salon.slug);
  await enlargeText(page.getByRole('heading', { name: salon.name, exact: true }));
  const book = page.getByRole('button', { name: service.name, exact: true });
  await expect(book).toHaveAccessibleDescription(/90\s*zł · 45 min/);
  await expectFits(book.getByText(service.name, { exact: true }));
  await expectFits(book.getByText(/90\s*zł/));
  const reviews = page.getByRole('region', { name: pl.salonReviews.title });
  const more = reviews.getByRole('button', { name: pl.salonReviews.more });
  for (const control of [book, more]) {
    const box = await control.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  await more.click();
  await expect(reviews.getByText(second.text)).toBeVisible();
  await more.evaluate((el) => {
    (el as HTMLElement).click();
    (el as HTMLElement).click();
  });
  await (await delayed).abort();
  await expect(reviews.getByRole('alert')).toHaveText(pl.error.network);
  await reviews.getByRole('button', { name: pl.retry }).click();
  for (const text of [first.text, second.text, last.text])
    await expect(reviews.getByText(text, { exact: true })).toHaveCount(1);
  await expect(more).toHaveCount(0);
  expect(cursors).toEqual([null, 'A', 'B', 'B']);
});

test('sends only with a rating and retries the same draft once', async ({ page }) => {
  const visit = {
    id: 'visit-it',
    salon,
    service,
    staff: { id: 'ola', displayName: 'Ola' },
    status: 'completed',
    date: '2026-12-02',
    time: '10:00',
    start: '2026-12-02T09:00:00Z',
    end: '2026-12-02T09:45:00Z',
    timezone: salon.timezone,
    currency: salon.currency,
    coupons: [],
    discountGrosze: 0,
    wishes: { mood: null, drink: null, note: null },
    wishQuestions: { mood: false, drinks: [], note: false },
    canChange: false,
    awaitingApproval: false,
    bookAgain: null,
    canChangeWishes: false,
  };
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'it-review'));
  const detail = '**/v1/client/appointments/' + visit.id;
  await reply(page, '**/v1/client/me', { email: 'it@example.test', locale: 'pl' });
  await reply(page, '**/v1/client/me/summary', { completed: 1, salons: 1, spent: [] });
  await reply(page, '**/v1/client/waitlist', { items: [] });
  await reply(page, '**/v1/client/appointments?scope=upcoming', { items: [] });
  await reply(page, '**/v1/client/appointments?scope=past', { items: [visit] });
  await reply(page, detail, visit);
  const writes: Route[] = [];
  await page.route(detail + '/review', (route) => {
    if (route.request().method() === 'PUT') {
      writes.push(route);
      return;
    }
    return route.fulfill({ json: { canReview: true, review: null } });
  });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await page.getByRole('tab', { name: 'Minione' }).click();
  await page
    .getByRole('button', { name: visit.time + ' ' + service.name + ', ' + salon.name })
    .click();
  const card = page.getByRole('region', { name: pl.review.title });
  await enlargeText(
    page.getByRole('heading', {
      name: new RegExp(`^(Jak oceniasz wizytę u Ola\\?|${service.name})$`),
    }),
  );
  const send = card.getByRole('button', { name: pl.review.send });
  const stars = card.getByRole('radiogroup', { name: pl.review.rating });
  const text = card.getByRole('textbox', { name: pl.review.text });
  const draft = 'Bardzo dokładne cięcie';
  await expect(send).toHaveCount(0);
  const firstStar = stars.getByRole('radio').first();
  await firstStar.focus();
  await firstStar.press('ArrowLeft');
  const five = stars.getByRole('radio').last();
  await expect(five).toBeChecked();
  await text.fill(draft);
  await send.evaluate((el) => {
    (el as HTMLElement).click();
    (el as HTMLElement).click();
  });
  await expect.poll(() => writes.length).toBe(1);
  await writes[0]!.abort();
  await expect(card.getByRole('alert')).toHaveText(pl.error.network);
  await expect(text).toHaveValue(draft);
  await expect(five).toBeChecked();
  await card.getByRole('button', { name: pl.retry }).click();
  await expect.poll(() => writes.length).toBe(2);
  for (const write of writes)
    expect(write.request().postDataJSON()).toEqual({ rating: 5, text: draft });
  await writes[1]!.fulfill({ json: { canReview: true, review: { rating: 5, text: draft } } });
  await expect(card.getByRole('status')).toHaveText(pl.review.thanks);
  await card.getByRole('button', { name: pl.review.change }).click();
  await expect(text).toHaveValue(draft);
  await expect(card.getByRole('status')).toHaveCount(0);
});

test('availability expires at salon midnight while the client is still on the previous day', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-03T14:59:40Z') });
  await page.clock.pauseAt(new Date('2026-12-03T14:59:55Z'));
  await reply(page, base, {
    ...salon,
    timezone: 'Asia/Tokyo',
    services: [service],
    staff: [
      {
        id: 'a',
        displayName: 'Anna',
        serviceIds: ['cut'],
        specialties: [],
        languages: [],
        prices: [],
      },
    ],
  });
  await reply(page, base + '/free-today', { date: '2026-12-03', staffIds: ['a'] });
  await reply(page, base + '/reviews*', empty);
  await page.goto(app.url + '/pl/b/' + salon.slug);
  const badge = page.getByText(pl.salon.freeToday);
  await expect(badge).toBeVisible();
  await page.clock.fastForward(6000);
  await expect(badge).toHaveCount(0, { timeout: 3000 });
  await expect(page.getByText('Anna', { exact: true })).toBeVisible();
});
