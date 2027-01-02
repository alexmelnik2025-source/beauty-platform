import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { addDays } from '../../mobile-business/src/day';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { backInShop, openShopSettings } from './shop-screens';
import { openWeek } from './calendar-panel';

const url = useAuditPreview();
const today = '2026-12-07';
const { calendar, more } = pl.navigation;
const clients = pl.clients.open;
const shop = pl.shop.open;
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const selected = (page: Page, name: string) =>
  expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');

async function middle(control: Locator) {
  await expect(control).toBeVisible();
  // A panel that has just opened may still move its rows down.
  let y = NaN;
  await expect
    .poll(async () => {
      const before = y;
      y = (await control.boundingBox())!.y;
      return y === before;
    })
    .toBe(true);
  const box = (await control.boundingBox())!;
  return box.y + box.height / 2;
}

async function drag(touch: CDPSession, dx: number, y: number) {
  const x = dx < 0 ? 260 : 40;
  // Native scrolling measures the speed: a busy machine must not turn a swipe into a slow drag.
  const start = Date.now() / 1000;
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    timestamp: start,
    touchPoints: [{ x, y }],
  });
  for (let i = 1; i <= 6; i++) {
    await new Promise((resolve) => setTimeout(resolve, 16));
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      timestamp: start + i * 0.016,
      touchPoints: [{ x: x + (dx * i) / 6, y }],
    });
  }
  return start + 6.5 * 0.016;
}
async function release(touch: CDPSession, timestamp?: number) {
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', timestamp, touchPoints: [] });
}
async function swipe(touch: CDPSession, dx: number, y = 410) {
  const end = await drag(touch, dx, y);
  await release(touch, end);
}

async function open(page: Page) {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date(today + 'T08:00:00Z'));
  await page.route('**' + auditBase + '/calendar?**', (r) => {
    const date = new URL(r.request().url()).searchParams.get('from');
    return r.fulfill({
      json: {
        from: date,
        to: date,
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
        staff: Array.from({ length: 6 }, (_, i) => ({
          id: 's' + i,
          displayName: 'Staff ' + i,
          days: [{ date, intervals: [{ start: '09:00', end: '11:00' }] }],
        })),
        appointments: [],
        timeOff: [],
        blocks: [],
      },
    });
  });
  await page.route('**' + auditBase + '/products', (r) =>
    r.fulfill({ json: { products: [], sold30Days: [] } }),
  );
  const customer = {
    id: 'bs',
    name: 'Anna BS',
    phone: '+48600100200',
    tags: [],
    visits: [],
    summary: {},
    products: { purchases: [], totals: [] },
  };
  await page.route('**/customers?*', (r) => r.fulfill({ json: [customer] }));
  await page.route('**/customers/bs', (r) => r.fulfill({ json: customer }));
  await page.goto(url());
  await selected(page, calendar);
  return page.context().newCDPSession(page);
}

for (const width of [320, 390]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true, locale: 'pl-PL' });
    test('week and staff gestures stay in the calendar, the date header swipes between roots', async ({
      page,
    }) => {
      const touch = await open(page);
      await openWeek(page);
      const week = page.getByTestId('week-' + today);
      await swipe(touch, -175, await middle(week));
      const next = page.getByTestId('week-' + addDays(today, 7));
      await expect(next).toBeVisible();
      await selected(page, calendar);
      await swipe(touch, 175, await middle(next));
      await expect(week).toBeVisible();
      const column = page.getByRole('button', { name: /^Staff 0 ·/ });
      const y = await middle(column);
      const left = (await column.boundingBox())!.x;
      await swipe(touch, -175, y);
      await expect.poll(async () => (await column.boundingBox())!.x).toBeLessThan(left - 45);
      await selected(page, calendar);
      const date = page.getByTestId('calendar-date');
      const headerY = await middle(date);
      const start = (await date.boundingBox())!.x;
      await drag(touch, -175, headerY);
      await expect.poll(async () => (await date.boundingBox())!.x).toBeLessThan(start - 80);
      await selected(page, calendar);
      await release(touch);
      await selected(page, clients);
      for (const name of [shop, more]) {
        await swipe(touch, -175);
        await selected(page, name);
      }
      for (const name of [shop, clients, calendar]) {
        await swipe(touch, 175);
        await selected(page, name);
      }
      // Two roots away the calendar starts afresh: the week is folded unless it is pinned.
      await expect(date).toBeInViewport();
      await expect(week).toHaveCount(0);
    });

    test('reduced motion waits for release, calendar summary swipes, inner screens do not', async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const touch = await open(page);
      const card = page.getByTestId('calendar-summary');
      await card.scrollIntoViewIfNeeded();
      const x = (await card.boundingBox())!.x;
      await drag(touch, -175, await middle(card));
      expect((await card.boundingBox())!.x).toBe(x);
      await selected(page, calendar);
      await release(touch);
      await selected(page, clients);
      await page.getByRole('button', { name: pl.clients.card + ': Anna BS' }).click();
      const back = page.getByRole('button', { name: pl.clients.back, exact: true });
      await expect(back).toBeVisible();
      await swipe(touch, -175);
      await selected(page, clients);
      await expect(back).toBeVisible();
      await back.click();
      await swipe(touch, -175);
      await selected(page, shop);
      await openShopSettings(page);
      await swipe(touch, -175);
      await selected(page, shop);
      await expect(
        page.getByRole('heading', { name: pl.businessMenu.shopSettings, exact: true }),
      ).toBeVisible();
      await backInShop(page);
      await swipe(touch, -175);
      await selected(page, more);
    });
  });
}
