import { expect, test, type Locator, type Page } from '@playwright/test';
import { openMessageRow } from './message-row';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { openBusinessMenu, serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
const locations = '**/v1/organizations/hx/locations';
const base = locations + '/salon';
const salon = {
  id: 'salon',
  name: 'Salon HX',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  reminderHoursBefore: 24,
  waitlistHoldMinutes: 0,
  rebookReminderDays: 30,
  rebookReminderText: null,
  version: 1,
};
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('beauty.business.refreshToken', 'hx-session'),
  );
  await page.route('**/v1/**', (route) => route.abort());
  await page.route('**/v1/auth/refresh', (route) =>
    route.fulfill({ json: { accessToken: 'hx-access', refreshToken: 'hx-session' } }),
  );
  await page.route('**/v1/me', (route) =>
    route.fulfill({
      json: {
        user: { id: 'owner' },
        organizations: [{ id: 'hx', name: salon.name, role: 'owner' }],
      },
    }),
  );
  await page.route(locations, (route) => route.fulfill({ json: [salon] }));
  await page.goto(app.url);
});

async function enlargeText(page: Page, heading: string) {
  const title = page.getByRole('heading', { name: heading, exact: true });
  const size = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  expect(await size()).toBeCloseTo(before * 1.3, 1);
}

async function expectWrapped(text: Locator) {
  await expect(text).toBeVisible();
  expect(
    await text.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      // The space at the end of a wrapped line hangs over the edge and is not drawn.
      const lines = [...range.getClientRects()].filter((line) => line.width > 6);
      const box = el.getBoundingClientRect();
      return (
        lines.length > 1 &&
        lines.every(
          (line) =>
            line.left >= Math.max(0, box.left) - 1 &&
            line.right <= Math.min(innerWidth, box.right) + 1 &&
            line.top >= box.top - 1 &&
            line.bottom <= box.bottom + 1,
        )
      );
    }),
  ).toBe(true);
}

test('retries the reply in its rating filter and offers the next unanswered page', async ({
  page,
}) => {
  const r = pl.reviews;
  const first = {
    id: 'new',
    customerName: 'Konstantynopolitańczykówna'.repeat(4),
    staffName: 'Anna',
    serviceName: 'Strzyżenie',
    visitStartAt: '2026-12-01T10:00:00Z',
    rating: 4,
    text: 'Znakomicie'.repeat(28),
    updatedAt: '2026-12-01T12:00:00Z',
    repliedAt: null as string | null,
    reply: null as string | null,
  };
  const older = { ...first, id: 'old', customerName: 'Ola', text: 'Druga opinia' };
  const five = {
    ...older,
    id: 'five',
    rating: 5,
    text: 'Pięć gwiazdek',
    reply: 'Dziękujemy!',
    repliedAt: '2026-12-01T13:00:00Z',
  };
  await page.route(base + '/review-settings', (route) =>
    route.fulfill({ json: { enabled: true, requestHours: 24, version: 1 } }),
  );
  const reads: URLSearchParams[] = [];
  await page.route(base + '/reviews*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    reads.push(query);
    const rows = [first, five, older];
    const start = rows.findIndex((item) => item.id === query.get('before')) + 1;
    const matches = rows
      .slice(start)
      .filter(
        (item) =>
          (!query.has('rating') || item.rating === Number(query.get('rating'))) &&
          (!query.has('unanswered') || !item.reply),
      );
    const items = query.has('unanswered') ? matches.slice(0, 1) : matches;
    return route.fulfill({
      json: {
        enabled: true,
        count: 3,
        average: 4.3,
        stars: [0, 0, 0, 2, 1],
        unanswered: first.reply ? 1 : 2,
        staff: [],
        services: [],
        items,
        nextBefore: items.length < matches.length ? items[0]!.id : null,
      },
    });
  });
  const writes: unknown[] = [];
  await page.route(base + '/reviews/new/reply', (route) => {
    const body = route.request().postDataJSON();
    writes.push(body);
    if (writes.length === 1) return route.abort('connectionreset');
    first.repliedAt = '2026-12-01T13:00:00Z';
    first.reply = body.text;
    return route.fulfill({ json: first });
  });

  await openBusinessMenu(page, r.open);
  await enlargeText(page, r.title);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByRole('button', { name: r.options }).click();
  const group = page.getByRole('group', { name: r.byStars });
  const fourStars = group.getByRole('button', { name: '★ 4 (2)' });
  await expect(page.getByText(five.text, { exact: true })).toBeVisible();
  await fourStars.click();
  await expect(fourStars).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(five.text, { exact: true })).toHaveCount(0);
  await button(fill(r.unanswered, { n: '2' })).click();
  await expect(page.getByText(older.text, { exact: true })).toHaveCount(0);
  const row = page.getByRole('group', { name: new RegExp('^' + first.customerName) });
  await expectWrapped(row.getByText(first.customerName, { exact: false }));
  await expectWrapped(row.getByText(first.text, { exact: true }));
  await expect(
    row.getByRole('img', { name: fill(pl.reports.ratings, { stars: '4/5' }), exact: true }),
  ).toBeVisible();
  await row.getByRole('button', { name: r.reply, exact: true }).click();
  const field = row.getByRole('textbox', { name: r.replyLabel });
  const publish = row.getByRole('button', { name: r.replySave });
  const limit = 'Ż'.repeat(1000);
  for (const [invalid, error] of [
    ['  \n ', r.replyRequired],
    [limit + '!', '1001 / 1000'],
  ] as const) {
    await field.fill(invalid);
    await publish.click();
    await expect(field).toHaveValue(invalid);
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toHaveAccessibleDescription('! ' + error);
  }
  expect(writes).toEqual([]);
  const draft = ' ' + limit + ' ';
  await field.fill(draft);
  await publish.click();
  await expect(field.page().getByTestId('offline-banner').getByRole('alert')).toHaveText(
    pl.offline.title,
  );
  await expect(field).toHaveValue(draft);
  await publish.click();
  await expect(row).toHaveCount(0);
  const expectedWrite = {
    text: limit,
    expectedUpdatedAt: first.updatedAt,
    expectedRepliedAt: null,
  };
  expect(writes).toEqual([expectedWrite, expectedWrite]);
  await expect(page.getByText(r.none, { exact: true })).toHaveCount(0);
  await button(r.more).click();
  await expect(page.getByText(older.text, { exact: true })).toBeVisible();
  expect(Object.fromEntries(reads.at(-1)!)).toEqual({
    rating: '4',
    unanswered: 'true',
    before: first.id,
  });
  await group.getByRole('button', { name: '★ 5 (1)' }).click();
  await expect(page.getByRole('status')).toHaveText(r.none);
  await expect(button(r.more)).toHaveCount(0);
  await button(r.allStars).click();
  await expect(page.getByText(older.text, { exact: true })).toBeVisible();
});

test('pasting a message preserves the whole draft and validates the trimmed text', async ({
  page,
}) => {
  const m = pl.messages;
  const writes: unknown[] = [];
  await page.route(base, (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: salon });
    const body = route.request().postDataJSON();
    writes.push(body);
    return route.fulfill({ json: { ...salon, ...body, version: 2 } });
  });
  await openBusinessMenu(page, m.open);
  await enlargeText(page, m.title);
  await openMessageRow(page, m.rebook);
  const field = page.getByRole('textbox', { name: m.rebookText });
  await expect(field).toHaveCount(0);
  await page.getByRole('switch', { name: m.rebookText }).check();
  const save = page.getByRole('button', { name: m.save, exact: true });
  const limit = 'Ż'.repeat(498) + '💈';
  const long = limit + '!';
  await field.fill(long);
  await save.click();
  await expect(field).toHaveValue(long);
  await expect(field).toHaveAccessibleDescription('! ' + m.badText);
  expect(writes).toEqual([]);
  await field.fill(' ' + limit + ' ');
  await save.click();
  await expect(page.getByRole('status')).toHaveText(m.saved);
  await openMessageRow(page, m.rebook);
  await expect(field).toHaveValue(limit);
  expect(writes).toEqual([{ version: 1, rebookReminderText: limit }]);
  expect(
    await field.evaluate(
      (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
    ),
  ).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
