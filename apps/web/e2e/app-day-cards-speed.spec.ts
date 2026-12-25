import { openImport, backToSettings } from './product-import';
import { stepCalendarDay } from './calendar-day-navigation';
import { expect, test, type Page, type Route } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const date = '2026-11-24';
const base = '/v1/organizations/org/locations/salon';
const publicPath = '/v1/public/locations/salon';
const location = {
  id: 'salon',
  name: 'Studio CQ',
  city: 'Warszawa',
  slug: 'salon',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  onlineBookingEnabled: true,
};
const team = [{ id: 'anna', displayName: 'Anna', active: true, serviceIds: [] }];
const hours = (open: boolean) => ({
  timezone: location.timezone,
  openingHours: [],
  todayHours: { date, intervals: open ? [{ start: '00:00', end: '24:00' }] : [] },
});
const products = Array.from({ length: 24 }, (_, i) => ({
  id: String(i),
  name: `Pomada ${i}`,
  active: true,
  priceGrosze: 2500,
  stockQuantity: 8,
  supplier: null,
  lowStockAt: null,
  purchasePriceGrosze: null,
}));
let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

async function prepare(page: Page) {
  await page.clock.setFixedTime(new Date(date + 'T10:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'test'));
  const reads = new Map<string, number>();
  await page.route('**/v1/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    reads.set(pathname, (reads.get(pathname) ?? 0) + 1);
    const replies: Record<string, unknown> = {
      '/v1/auth/refresh': { accessToken: 'test' },
      '/v1/me': {
        user: { id: 'owner' },
        organizations: [{ id: 'org', role: 'owner', name: 'Studio CQ' }],
      },
      '/v1/organizations/org/locations': [location],
      '/v1/organizations/org/permissions': { me: { role: 'owner', permissions: {} } },
      '/v1/me/notifications/unread-count': { unread: 0 },
      [base]: location,
      [publicPath]: hours(true),
      [base + '/services']: [],
      [base + '/staff']: team,
      [base + '/calendar']: {
        from: searchParams.get('from'),
        location,
        staff: [],
        appointments: [],
      },
      [base + '/products']: { products, sold30Days: [] },
      [base + '/shop/integrations/base']: {
        connected: true,
        tokenReadable: true,
        inventoryId: 'catalog',
        importedProducts: 1,
        tokenHint: '1234',
        syncEveryMinutes: 60,
      },
    };
    return pathname in replies
      ? route.fulfill({ json: replies[pathname] })
      : route.fulfill({ status: 404 });
  });
  return (path: string) => reads.get(path) ?? 0;
}

// Use Chromium's function call counters in the exported app. The component creating
// each testID is the innermost function containing its string literal, even after minification.
async function renderCount(page: Page, testId: string) {
  const entries = await page.coverage.stopJSCoverage();
  const marker = JSON.stringify(testId);
  const entry = entries.find((e) => e.source?.includes(marker));
  expect(entry, testId).toBeDefined();
  const offset = entry!.source!.indexOf(marker);
  const component = entry!.functions
    .map((f) => f.ranges[0]!)
    .filter((r) => r.startOffset <= offset && r.endOffset > offset)
    .sort((a, b) => a.endOffset - a.startOffset - (b.endOffset - b.startOffset))[0];
  expect(component, testId).toBeDefined();
  return component!.count;
}

test('changing a day filter reuses the day cards', async ({ page }) => {
  const reads = await prepare(page);
  await page.goto(app.url);
  const current = page.getByTestId('clients-now');
  const setup = page.getByRole('group', { name: t.setup.title });
  await expect(setup.getByRole('button')).toBeVisible();
  const picker = page.getByRole('button', {
    name: `${t.navigation.specialist}: ${t.navigation.allStaff}`,
    exact: true,
  });
  const paths = [base, publicPath, base + '/services', base + '/staff'];
  const initial = paths.map(reads);

  await page.getByTestId('calendar-filter').getByRole('button', { name: /Anna/ }).click();
  await expect(picker).toHaveAttribute('aria-pressed', 'false');
  await picker.click();
  await expect(picker).toHaveAttribute('aria-pressed', 'true');
  expect(paths.map(reads)).toEqual(initial);
  await page.getByTestId('calendar-summary-action').click();
  await expect(current.getByRole('heading')).toHaveAccessibleDescription(
    t.clientsNow.openUntilMidnight,
  );
  const opened = paths.map(reads);
  await page.coverage.startJSCoverage();
  // Include one update inside the card as a positive control for the profiler.
  await current.getByRole('button').click();
  await expect(current.getByRole('button')).toHaveAttribute('aria-expanded', 'true');
  expect(await renderCount(page, 'clients-now')).toBe(1);
  await page.getByTestId('day-summary-back').click();
  await setup.getByRole('button', { name: `${t.navigation.more}: ${t.setup.title}` }).click();
  await expect(
    setup.getByRole('button', { name: `${t.navigation.more}: ${t.setup.title}` }),
  ).toHaveAttribute('aria-expanded', 'true');
  expect(paths.map(reads)).toEqual(opened);
});

test('returning to today discards the old pending hours', async ({ page }) => {
  await prepare(page);
  // Keep the returning calendar pending so its ordinary refresh cannot hide a stale card.
  let calendar: Route | undefined;
  let visitsToToday = 0;
  await page.route('**' + base + '/calendar?*', (route) => {
    if (new URL(route.request().url()).searchParams.get('from') === date && ++visitsToToday === 2) {
      calendar = route;
      return;
    }
    return route.fallback();
  });
  let first: Route | undefined;
  await page.route('**' + publicPath, (route) => {
    if (!first) {
      first = route;
      return;
    }
    return route.fulfill({ json: hours(false) });
  });
  await page.goto(app.url);
  await page.getByTestId('calendar-summary-action').click();
  await expect.poll(() => !!first).toBe(true);
  const card = page.getByTestId('clients-now');
  await page.getByTestId('day-summary-back').click();
  await stepCalendarDay(page, 1);
  await page.getByTestId('calendar-summary-action').click();
  await expect(card).toHaveCount(0);
  await page.getByTestId('day-summary-back').click();
  await stepCalendarDay(page, -1);
  await page.getByTestId('calendar-summary-action').click();
  await expect(card.getByRole('heading')).toHaveAccessibleDescription(t.clientsNow.closedNow);
  const finished = page.waitForEvent('requestfinished', (r) => r === first!.request());
  await first!.fulfill({ json: hours(true) });
  await finished;
  await card.getByRole('button').click();
  await expect(card.getByRole('heading')).toHaveAccessibleDescription(t.clientsNow.closedNow);
  await expect(card).toContainText(t.clientsNow.closedToday);
  await expect.poll(() => !!calendar).toBe(true);
  await calendar!.fallback();
});

test('leaving setup stops further staff reads and a completed checklist is reused', async ({
  page,
}) => {
  await prepare(page);
  const staff = ['Anna', 'Ola'].map((name) => ({
    id: name,
    displayName: name,
    active: true,
    serviceIds: ['cut'],
  }));
  await page.route('**' + base + '/services', (route) =>
    route.fulfill({ json: [{ id: 'cut', active: true }] }),
  );
  await page.route('**' + base + '/staff', (route) => route.fulfill({ json: staff }));
  const calls: string[] = [];
  let first: Route | undefined;
  await page.route('**' + base + '/staff/*/working-hours', (route) => {
    calls.push(new URL(route.request().url()).pathname);
    if (!first) {
      first = route;
      return;
    }
    return route.fulfill({
      json: { weekly: [{ weekday: 2, intervals: [{ start: '09:00', end: '17:00' }] }] },
    });
  });
  await page.goto(app.url);
  await expect.poll(() => !!first).toBe(true);
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  const setup = page.getByRole('group', { name: t.setup.title });
  await tab(t.navigation.more).click();
  await expect(setup).toHaveCount(0);
  await tab(t.navigation.calendar).click();
  const summary = fill(t.setup.lead, { n: '1' });
  await expect(setup.getByRole('heading')).toHaveAccessibleDescription(summary);
  const finished = page.waitForEvent('requestfinished', (r) => r === first!.request());
  await first!.fulfill({ json: { weekly: [] } });
  await finished;
  await tab(t.navigation.more).click();
  await tab(t.navigation.calendar).click();
  await expect(setup.getByRole('heading')).toHaveAccessibleDescription(summary);
  expect(calls).toEqual(Array(2).fill(base + '/staff/Anna/working-hours'));
});

test('returning to Base reuses its status and typing a count renders one stocktake row', async ({
  page,
}) => {
  const reads = await prepare(page);
  await page.goto(app.url);
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await tab(t.shop.open).click();
  const offOnce = '**' + base + '/shop/integrations/base';
  await page.route(offOnce, (route) => route.fulfill({ json: { connected: false } }), { times: 1 });
  await tab(t.navigation.shopSettingsTab).click();
  await openImport(page, 'pl');
  const heading = page.getByRole('heading', { name: t.shop.base.title });
  await expect(heading).toHaveAccessibleDescription(t.shop.base.off);
  await backToSettings(page, 'pl');
  await tab(t.navigation.products).click();
  // Connecting Base in the cabinet must be visible on the next visit to Integrations.
  for (let i = 0; i < 2; i++) {
    await tab(t.navigation.shopSettingsTab).click();
    await openImport(page, 'pl');
    await expect(heading).toHaveAccessibleDescription(
      fill(t.shop.base.connected, { hint: '1234', n: '1' }),
    );
    await backToSettings(page, 'pl');
    await tab(t.navigation.products).click();
  }
  expect(reads(base + '/shop/integrations/base')).toBe(1);
  // Keep the action in the header while the virtualized list fills in below it.
  const inventory = page.getByRole('button', { name: t.navigation.inventory, exact: true });
  await inventory.click();
  await expect(inventory).toHaveAttribute('aria-expanded', 'true');
  const count = page.getByRole('button', { name: t.products.stocktake, exact: true });
  await count.click();
  await expect(count).toHaveAttribute('aria-expanded', 'true');
  const stock = page.getByTestId('stocktake');
  await expect(stock.getByTestId('stocktake-row')).toHaveCount(products.length);
  const initialReads = reads(base + '/products');
  await page.coverage.startJSCoverage();
  await stock
    .getByRole('textbox', {
      name: fill(t.products.stocktakeCount, { name: products[0]!.name }),
      exact: true,
    })
    .fill('9');
  await expect(stock.getByRole('button', { name: t.products.stocktakeSave })).toBeEnabled();
  expect(await renderCount(page, 'stocktake-row')).toBe(1);
  expect(reads(base + '/products')).toBe(initialReads);
});

test('stock tools below the list stay in place from their first appearance', async ({ page }) => {
  await prepare(page);
  // Record where the button is after every change of the page. While the list adds rows in
  // batches, a button that moves between press and release loses the tap.
  await page.addInitScript((label) => {
    const places: number[] = [];
    Object.assign(window, { stocktakePlaces: places });
    new MutationObserver(() => {
      const list = document.querySelector('[data-testid="products"]');
      const button = [...(list?.querySelectorAll('[role="button"]') ?? [])].find(
        (item) => item.textContent === label,
      );
      if (!list || !button) return;
      const place = Math.round(button.getBoundingClientRect().y + list.scrollTop);
      if (places.at(-1) !== place) places.push(place);
    }).observe(document, { subtree: true, childList: true, attributes: true });
  }, t.products.stocktake);
  await page.goto(app.url);
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await tab(t.shop.open).click();
  await page.getByRole('button', { name: t.products.stocktake, exact: true }).click();
  const rows = page.getByTestId('stocktake').getByTestId('stocktake-row');
  await expect(rows).toHaveCount(products.length);
  const list = page.getByTestId('products');
  await expect(list.getByText(products.at(-1)!.name, { exact: true })).toHaveCount(2);
  expect(
    await page.evaluate(() => (window as unknown as { stocktakePlaces: number[] }).stocktakePlaces),
  ).toHaveLength(1);
});

test('stock tools of a long list appear only below its last product', async ({ page }) => {
  await prepare(page);
  // Scrolling adds rows only while the clock runs.
  await page.clock.setSystemTime(new Date(date + 'T10:00:00Z'));
  const long = Array.from({ length: 100 }, (_, i) => ({
    ...products[0]!,
    id: String(i),
    name: `Pomada ${i}`,
  }));
  await page.route('**' + base + '/products', (route) =>
    route.fulfill({ json: { products: long, sold30Days: [] } }),
  );
  await page.goto(app.url);
  await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
  const list = page.getByTestId('products');
  const last = list.getByText(long.at(-1)!.name, { exact: true });
  const button = list.getByRole('button', { name: t.products.stocktake, exact: true });
  await expect(list.getByText(long[0]!.name, { exact: true })).toBeVisible();
  await expect(last).toHaveCount(0);
  await expect(button).toHaveCount(0);
  await expect
    .poll(async () => {
      await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
      return button.count();
    })
    .toBe(1);
  await expect(last).toHaveCount(1);
  await button.click();
  await expect(page.getByTestId('stocktake').getByTestId('stocktake-row')).toHaveCount(long.length);
});
