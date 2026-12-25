import { expect, test, type Locator, type Page } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { stepCalendarDay } from './calendar-day-navigation';

const preview = useAuditPreview();
const date = '2026-12-25';
const names = ['Ilian', 'Ilya', 'Alexandr', 'Nazar', 'Anna'];

/** A Warsaw salon working 18:00–24:00, opened by a phone in another time zone. */
async function openCalendar(page: Page, count: number, time: string, blocked = false) {
  await installAuditSession(page, 'owner');
  await page.clock.install({ time: new Date(date + 'T' + time + 'Z') });
  const team = names.slice(0, count).map((displayName, sortOrder) => ({
    id: 's' + sortOrder,
    displayName,
    sortOrder,
    active: true,
    locationId: 'loc',
  }));
  // A started visit cannot be moved, but blocked time can.
  let visit = {
    id: 'visit',
    staff: team[0],
    date,
    time: '20:00',
    start: date + 'T20:00:00+01:00',
    end: date + 'T21:00:00+01:00',
    status: 'confirmed',
    version: 3,
    service: { id: 'cut', name: 'Strzyżenie' },
    customer: { name: 'Marek' },
  };
  let block = {
    id: 'block',
    staffId: 's0',
    locationId: 'loc',
    date,
    time: '19:00',
    start: date + 'T19:00:00+01:00',
    end: date + 'T20:00:00+01:00',
    reason: 'Przerwa',
    version: 5,
  };
  await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: team }));
  await page.route('**' + auditBase + '/calendar?**', (r) => {
    const params = new URL(r.request().url()).searchParams;
    const day = params.get('from')!;
    return r.fulfill({
      json: {
        from: day,
        to: params.get('to'),
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
        staff: team.map((person) => ({
          ...person,
          days: [{ date: day, intervals: [{ start: '18:00', end: '24:00' }] }],
        })),
        appointments: day === date ? [visit] : [],
        blocks: day === date && blocked ? [block] : [],
        timeOff: [],
      },
    });
  });
  const writes: unknown[] = [];
  await page.route('**' + auditBase + '/appointments/visit/reschedule', (r) => {
    const body = r.request().postDataJSON();
    writes.push(body);
    visit = {
      ...visit,
      time: body.start.slice(11, 16),
      start: body.start,
      end: new Date(Date.parse(body.start) + 3_600_000).toISOString(),
      version: 4,
    };
    return r.fulfill({ json: visit });
  });
  await page.route('**' + auditBase + '/time-blocks/block', (r) => {
    const body = r.request().postDataJSON();
    writes.push(body);
    block = { ...block, ...body, version: 6 };
    return r.fulfill({ json: block });
  });
  await page.goto(preview());
  await expect(page.getByTestId(/^calendar-column-/)).toHaveCount(count);
  return writes;
}

const line = (page: Page) => page.getByTestId('calendar-now-line');
const time = (page: Page) => page.getByTestId('calendar-now-time');
const lineY = async (page: Page) => (await line(page).first().boundingBox())!.y;

/** Hold, drag and release with a finger. */
async function drag(page: Page, x: number, y: number, dy: number, preview: Locator) {
  const input = await page.context().newCDPSession(page);
  await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  // The calendar locks scrolling once the hold has been recognized.
  await expect(page.getByTestId('day-scroll')).toHaveCSS('overflow-y', 'hidden');
  await input.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x, y: y + dy }],
  });
  await expect(preview).toBeVisible();
  await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await input.detach();
}

test.use({
  locale: 'pl-PL',
  timezoneId: 'America/New_York',
  viewport: { width: 390, height: 844 },
});

for (const count of [1, 3]) {
  test(count + ' specialists share one thin line with the plain exact time', async ({ page }) => {
    await openCalendar(page, count, '18:40:10');
    await expect(time(page)).toHaveText('19:40');
    await expect(line(page)).toHaveCount(count);
    const grid = (await page.getByTestId('calendar-columns').boundingBox())!;
    // The columns take the measured width just after the first layout.
    await expect
      .poll(async () => {
        const last = (await line(page).last().boundingBox())!;
        return Math.abs(last.x + last.width - grid.x - grid.width);
      })
      .toBeLessThan(1);
    const parts = await line(page).evaluateAll((elements) =>
      elements.map((element) => {
        const { left, right, top, height } = element.getBoundingClientRect();
        return { left, right, top, height, color: getComputedStyle(element).backgroundColor };
      }),
    );
    let edge = grid.x;
    for (const part of parts) {
      expect(part).toMatchObject({ top: parts[0]!.top, height: 1, color: 'rgb(207, 63, 50)' });
      expect(part.left).toBeCloseTo(edge, 0);
      edge = part.right;
    }
    const label = (await time(page).boundingBox())!;
    expect(Math.abs(label.y + label.height / 2 - parts[0]!.top)).toBeLessThan(2);
    expect(label.x + label.width).toBeLessThanOrEqual(grid.x);
    await expect(time(page)).toHaveCSS('color', 'rgb(207, 63, 50)');
    await expect(time(page)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(time(page)).toHaveCSS('border-top-width', '0px');
    if (count === 3)
      await page.screenshot({ path: 'e2e/screenshots/vf9-now-line-390.png', fullPage: true });
  });
}

test('another day has no line or time', async ({ page }) => {
  await openCalendar(page, 3, '18:40:10');
  await expect(line(page)).toHaveCount(3);
  await stepCalendarDay(page, 1);
  await expect(page.getByTestId('free-18:00')).toHaveCount(3);
  await expect(line(page)).toHaveCount(0);
  await expect(time(page)).toHaveCount(0);
  await expect(page.getByText('19:00', { exact: true })).toBeVisible();
});

test('a new minute moves the line and time without rendering the visits again', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const map = Array.prototype.map;
    const counter = window as unknown as { cardRenders: number };
    counter.cardRenders = 0;
    // StaffGrid maps its grid items (the only rows with `whole`) to visit cards.
    Array.prototype.map = function (this: unknown[], callback, receiver) {
      const first = this[0] as { whole?: boolean; visit?: unknown } | undefined;
      if (first?.whole !== undefined && first.visit) counter.cardRenders++;
      return map.call(this, callback, receiver);
    } as typeof map;
  });
  const renders = () =>
    page.evaluate(() => (window as unknown as { cardRenders: number }).cardRenders);
  await openCalendar(page, 3, '18:40:40');
  await expect(time(page)).toHaveText('19:40');
  // Stay before the next background refresh of the day.
  await page.clock.pauseAt(new Date(date + 'T18:40:58Z'));
  const [before, y] = [await renders(), await lineY(page)];
  expect(before).toBeGreaterThan(0);
  await page.clock.runFor(3000);
  await expect(time(page)).toHaveText('19:41');
  expect((await lineY(page)) - y).toBeCloseTo(1.2, 1);
  expect(await renders()).toBe(before);
});

test('the time is right at once after returning to the app', async ({ page }) => {
  await openCalendar(page, 1, '18:40:50');
  await expect(time(page)).toHaveText('19:40');
  const show = (state: 'hidden' | 'visible') =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  await show('hidden');
  // Stay before the next background refresh of the day.
  await page.clock.pauseAt(new Date(date + 'T18:41:05Z'));
  await expect(time(page)).toHaveText('19:40');
  await show('visible');
  await expect(time(page)).toHaveText('19:41');
});

test('the line leaves yesterday at midnight in the salon', async ({ page }) => {
  await openCalendar(page, 3, '22:59:40');
  await expect(time(page)).toHaveText('23:59');
  await expect(line(page)).toHaveCount(3);
  await page.clock.pauseAt(new Date(date + 'T22:59:58Z'));
  await page.clock.runFor(3000);
  await expect(line(page)).toHaveCount(0);
  await expect(time(page)).toHaveCount(0);
  await expect(page.getByTestId('calendar-visit-visit')).toHaveCount(1);
});

test.describe('320px phone', () => {
  test.use({ viewport: { width: 320, height: 740 }, isMobile: true, hasTouch: true });

  test('the time stays in place while specialists scroll sideways', async ({ page }) => {
    await openCalendar(page, 5, '18:40:10');
    const before = await time(page).boundingBox();
    const grid = page.getByTestId('calendar-columns');
    await grid.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
    });
    await expect(page.getByTestId('calendar-column-s4')).toBeInViewport({ ratio: 0.1 });
    expect(await grid.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    expect(await time(page).boundingBox()).toEqual(before);
    await expect(line(page).last()).toBeInViewport();
  });

  test('the time covers the hour label and fits with 200% text', async ({ page }) => {
    // React Native Web always reports a font scale of 1. Give the app the phone's value.
    await page.route('**/_expo/**/*.js', async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replaceAll('fontScale:1', 'fontScale:2');
      await route.fulfill({ response, body });
    });
    await openCalendar(page, 3, '18:05:10');
    await page.evaluate(() => {
      for (const sheet of document.styleSheets)
        for (const rule of sheet.cssRules) {
          if (!(rule instanceof CSSStyleRule)) continue;
          for (const property of ['font-size', 'line-height']) {
            const size = rule.style.getPropertyValue(property);
            if (size.endsWith('px')) rule.style.setProperty(property, parseFloat(size) * 2 + 'px');
          }
        }
    });
    await expect(time(page)).toHaveText('19:05');
    await expect(time(page)).toHaveCSS('font-size', '20px');
    await expect(page.getByText('19:00', { exact: true })).toHaveCount(0);
    await expect(page.getByText('20:00', { exact: true })).toHaveCount(1);
    const label = (await time(page).boundingBox())!;
    const grid = (await page.getByTestId('calendar-columns').boundingBox())!;
    expect(label.x).toBeGreaterThanOrEqual(0);
    expect(label.x + label.width).toBeLessThanOrEqual(grid.x);
    expect(label.height).toBe(28);
  });

  test('an entry can be held exactly on the line and moved', async ({ page }) => {
    const writes = await openCalendar(page, 3, '18:40:10', true);
    await page.getByTestId('calendar-visit-visit').scrollIntoViewIfNeeded();
    const line0 = (await line(page).first().boundingBox())!;
    const column = page.getByTestId('calendar-column-s0');
    await expect(column).toContainText('19:00');
    await drag(page, line0.x + 30, line0.y + 0.5, 144, column.getByText('21:00–22:00'));
    await expect
      .poll(() => writes)
      .toEqual([{ start: date + 'T21:00:00+01:00', end: date + 'T22:00:00+01:00', version: 5 }]);
    await expect(line(page)).toHaveCount(3);
  });

  test('an entry can be resized by a handle under the line', async ({ page }) => {
    const writes = await openCalendar(page, 3, '18:58:00', true);
    const handle = page.getByTestId('resize-block');
    await handle.scrollIntoViewIfNeeded();
    const box = (await handle.boundingBox())!;
    const y = (await lineY(page)) + 0.5;
    expect(y).toBeGreaterThan(box.y);
    expect(y).toBeLessThan(box.y + box.height);
    const column = page.getByTestId('calendar-column-s0');
    await drag(page, box.x + 30, y, -18, column.getByText('19:00–19:45'));
    await expect.poll(() => writes).toEqual([{ end: date + 'T19:45:00+01:00', version: 5 }]);
  });

  test('a visit can be dragged across the line', async ({ page }) => {
    const writes = await openCalendar(page, 3, '18:44:10');
    const visit = page.getByTestId('calendar-visit-visit');
    await visit.scrollIntoViewIfNeeded();
    const box = (await visit.boundingBox())!;
    const from = box.y + 3;
    expect(from).toBeGreaterThan(await lineY(page));
    expect(from - 24).toBeLessThan(await lineY(page));
    await drag(page, box.x + 30, from, -24, visit.getByText('19:45–20:45'));
    await expect.poll(() => writes).toEqual([{ start: date + 'T19:45:00+01:00', version: 3 }]);
    await expect(visit).toContainText('19:45–20:45');
  });
});
