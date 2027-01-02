import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { openClientTab } from './client-tabs';
import { expect, test, type Page, type Route } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const profile = { id: 'ek', email: 'ek@example.com', locale: 'pl' };
let app: Awaited<ReturnType<typeof serveApp>>;

test.use({ viewport: { width: 320, height: 640 }, isMobile: true, locale: 'pl-PL' });
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ek-session'));
  await page.route('**/v1/client/me', (route) => route.fulfill({ json: profile }));
  await page.route('**/v1/client/appointments?scope=*', (route) =>
    route.fulfill({ json: { items: [] } }),
  );
  await page.route('**/v1/client/waitlist', (route) => route.fulfill({ json: { items: [] } }));
});

async function doublePressRetry(page: Page) {
  await page.getByRole('button', { name: t.retry, exact: true }).evaluate((node: HTMLElement) => {
    node.click();
    node.click();
  });
}

test('an unreadable profile keeps the saved session and retries once', async ({ page }) => {
  let profiles = 0;
  let retry: Route | undefined;
  await page.route('**/v1/client/me', async (route) => {
    profiles++;
    if (profiles === 1) await route.fulfill({ contentType: 'application/json', body: '{"id":' });
    else retry = route;
  });
  await page.goto(app.url);
  await expect(page.getByRole('alert')).toHaveText(t.error.network);
  expect(await page.evaluate(() => localStorage.getItem('beauty.client.session'))).toBe(
    'ek-session',
  );
  await doublePressRetry(page);
  await expect.poll(() => Boolean(retry)).toBe(true);
  await retry!.fulfill({ json: profile });
  await openClientTab(page, 'visits');
  await expect(page.getByText(t.visits.emptyUpcoming)).toBeVisible();
  expect(profiles).toBe(2);
});

test('quick tab switches reuse visits and history at 320 px and 130% text', async ({ page }) => {
  const now = new Date('2026-11-30T08:00:00Z');
  await page.clock.setFixedTime(now);
  const requests: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.pathname.startsWith('/v1/client/')) requests.push(url.pathname + url.search);
  });
  await page.route('**/v1/client/me/summary', (route) =>
    route.fulfill({ json: { completed: 0, salons: 0, firstVisitAt: null, spent: [] } }),
  );
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  await expect(page.getByText(t.visits.emptyUpcoming)).toBeVisible();
  const upcoming = page.getByRole('tab', { name: t.visits.upcoming });
  const past = page.getByRole('tab', { name: 'Minione' });
  for (const tab of await page.getByRole('tab').all()) {
    const box = await tab.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
  }
  await past.click();
  await expect(page.getByText(t.visits.emptyPast)).toBeVisible();
  await upcoming.click();
  await expect(upcoming).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText(t.visits.emptyUpcoming)).toBeVisible();
  await past.click();
  await expect(page.getByText(t.visits.emptyPast)).toBeVisible();
  expect(requests.sort()).toEqual([
    '/v1/client/appointments?scope=past',
    '/v1/client/appointments?scope=upcoming',
    '/v1/client/market/favorites',
    '/v1/client/me',
    '/v1/client/me/summary',
    '/v1/client/waitlist',
  ]);
  await page.clock.setFixedTime(new Date(now.getTime() + 31_000));
  await upcoming.click();
  await expect.poll(() => requests.filter((url) => url.endsWith('scope=upcoming')).length).toBe(2);
  await expect(page.getByText(t.visits.emptyUpcoming)).toBeVisible();
  expect(requests.filter((url) => url.endsWith('scope=past'))).toHaveLength(2);
});

test('retry after an offline favourite removal deletes once and keeps the empty list on return', async ({
  page,
}) => {
  let reads = 0;
  let deletes = 0;
  let retry: Route | undefined;
  await page.route('**/v1/client/favorites', (route) => {
    reads++;
    return route.fulfill({ json: { items: [{ slug: 'ek', name: 'Studio EK', bookable: false }] } });
  });
  await page.route('**/v1/client/favorites/ek', async (route) => {
    expect(route.request().method()).toBe('DELETE');
    if (++deletes === 1) await route.abort('internetdisconnected');
    else retry = route;
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: t.visits.profile, exact: true }).click();
  const favorites = page.getByRole('tab', { name: t.favorites.tab });
  await favorites.click();
  await page.getByRole('button', { name: t.catalog.more, exact: true }).click();
  await page.getByRole('button', { name: t.favorites.remove + ': Studio EK' }).click();
  await expect(page.getByRole('alert')).toHaveText(t.error.network);
  await doublePressRetry(page);
  await expect.poll(() => Boolean(retry)).toBe(true);
  await retry!.fulfill({ status: 204 });
  await expect(page.getByText(t.favorites.empty)).toBeVisible();
  await page.getByRole('tab', { name: t.appTitle, exact: true }).click();
  await page.getByRole('tab', { name: t.visits.upcoming }).click();
  await expect(page.getByText(t.visits.emptyUpcoming)).toBeVisible();
  await page.getByRole('tab', { name: t.visits.profile, exact: true }).click();
  await favorites.click();
  await expect(page.getByText(t.favorites.empty)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect([reads, deletes]).toEqual([1, 2]);
});

test('retry leaves the waitlist after reconnection without reloading the list', async ({
  page,
}) => {
  let reads = 0;
  let cancels = 0;
  await page.route('**/v1/client/waitlist', (route) => {
    reads++;
    return route.fulfill({
      json: {
        items: [
          {
            id: 'waiting',
            salon: { slug: 'ek', name: 'Studio EK' },
            date: '2026-12-02',
            serviceId: 'cut',
            serviceName: 'Strzyżenie',
            staffName: null,
            status: 'waiting',
          },
        ],
      },
    });
  });
  await page.route('**/v1/client/waitlist/waiting/cancel', (route) => {
    expect(route.request().method()).toBe('POST');
    return ++cancels === 1 ? route.abort('internetdisconnected') : route.fulfill({ status: 204 });
  });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  const leave = page.getByRole('button', { name: new RegExp('^' + t.waitlist.leave + ':') });
  await leave.click();
  await page.getByRole('button', { name: t.waitlist.leaveYes, exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText(t.error.network);
  await doublePressRetry(page);
  await expect(leave).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect([reads, cancels]).toEqual([1, 2]);
});

test('Find a salon opens the catalogue with an empty search', async ({ page }) => {
  await page.route('**/v1/public/locations?*', (route) =>
    route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 50, openNowCount: 0 } }),
  );
  await page.goto(app.url);
  const search = page.waitForRequest('**/v1/public/locations?*');
  await page.getByRole('button', { name: homeWords('pl').search, exact: true }).click();
  expect(new URL((await search).url()).searchParams.get('q')).toBeNull();
  await expect(page.getByRole('searchbox', { name: t.catalog.search })).toHaveValue('');
});
