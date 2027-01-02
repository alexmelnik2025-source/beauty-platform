import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { addDays, dayTitle } from '../../mobile-business/src/day';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openWeek } from './calendar-panel';

const url = useAuditPreview();
const t = DICTIONARIES.pl;
const today = '2026-12-16';
const week = (n: number) => addDays(today, 7 * n);

async function open(page: Page) {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date(today + 'T08:00:00Z'));
  const reads: string[] = [];
  const gates = new Map<string, Promise<void>>();
  await page.route('**' + auditBase + '/calendar?**', async (r) => {
    const date = new URL(r.request().url()).searchParams.get('from')!;
    reads.push(date);
    await gates.get(date);
    const staff = {
      id: 's',
      displayName: 'Anna',
      days: [{ date, intervals: [{ start: '09:00', end: '21:00' }] }],
    };
    await r
      .fulfill({
        json: {
          from: date,
          to: date,
          location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
          staff: [staff],
          appointments: [
            {
              id: 'v' + date,
              staff,
              date,
              time: '10:00',
              start: date + 'T10:00:00+01:00',
              end: date + 'T11:00:00+01:00',
              status: 'confirmed',
              service: { name: 'Cut' },
              customer: { name: 'Klient ' + date },
            },
          ],
          timeOff: [],
          blocks: [],
        },
      })
      .catch(() => undefined);
  });
  await page.goto(url());
  await expect(page.getByText('Klient ' + today)).toBeVisible();
  await openWeek(page);
  return { reads, gates, touch: await page.context().newCDPSession(page) };
}

/** One finger from (x, y) by (dx, dy), without waiting for the strip to settle. */
async function swipe(
  touch: CDPSession,
  from: { x: number; y: number },
  dx: number,
  dy = 0,
  { steps = 8, pause = 16, release = true } = {},
) {
  // The time of each event is set, so a busy machine does not turn a fast swipe into a slow one.
  const start = Date.now() / 1000;
  const at = (step: number) => start + (step * pause) / 1000;
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [from],
    timestamp: at(0),
  });
  for (let i = 1; i <= steps; i++) {
    await new Promise((resolve) => setTimeout(resolve, pause));
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: from.x + (dx * i) / steps, y: from.y + (dy * i) / steps }],
      timestamp: at(i),
    });
  }
  if (release)
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
      timestamp: at(steps + 0.5),
    });
}
const scrollTop = (page: Page) => page.getByTestId('day-scroll').evaluate((el) => el.scrollTop);
async function middle(page: Page, id: string) {
  const box = (await page.getByTestId(id).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

for (const reducedMotion of ['no-preference', 'reduce'] as const)
  test.describe('week strip, motion ' + reducedMotion, () => {
    test.use({
      locale: 'pl-PL',
      hasTouch: true,
      isMobile: true,
      viewport: { width: 390, height: 844 },
      reducedMotion,
    });

    test('straight, diagonal, short and vertical gestures from a day number', async ({ page }) => {
      const { touch } = await open(page);
      // Leave room for the page to move both ways.
      await page.getByTestId('day-scroll').evaluate((el) => (el.scrollTop = 40));
      let at = 0;
      for (const [name, dx, dy, options] of [
        ['straight', -200, 0, {}],
        ['back', 200, 0, {}],
        ['diagonal down', -150, 120, {}],
        ['diagonal up', 150, -120, {}],
        ['45 degrees', -130, 128, {}],
        ['short and fast', 60, 14, { steps: 3, pause: 8 }],
      ] as const) {
        await swipe(touch, await middle(page, 'day-' + week(at)), dx, dy, options);
        at += dx < 0 ? 1 : -1;
        await expect(page.getByTestId('week-' + week(at)), name).toBeVisible();
        expect(await scrollTop(page), name).toBe(40);
        await expect(page.getByTestId(/^day-\d/), name).toHaveCount(7);
        await expect(page.getByTestId('day-' + week(at))).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByText('Klient ' + week(at))).toBeVisible();
        // The page under the finger is the one that stays.
        await expect
          .poll(async () => (await page.getByTestId('day-' + week(at)).boundingBox())!.x)
          .toBeGreaterThan(100);
      }
      await swipe(touch, await middle(page, 'day-' + week(at)), 6, -120);
      await expect.poll(() => scrollTop(page)).toBeGreaterThan(100);
      await expect(page.getByTestId('week-' + week(at))).toBeAttached();
      await expect(page.getByRole('tab', { name: t.navigation.calendar })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    });

    test('follows the finger, returns after a small move and keeps taps', async ({ page }) => {
      const { touch, reads } = await open(page);
      const day = page.getByTestId('day-' + today);
      const start = await middle(page, 'day-' + today);
      await swipe(touch, start, -60, 0, { release: false });
      await expect
        .poll(async () => (await middle(page, 'day-' + today)).x)
        .toBeLessThan(start.x - 25);
      // The next week is there to see, but only the current one can be found or read aloud.
      await expect(page.getByLabel(dayTitle(week(1), 'pl'))).toHaveCount(1);
      await expect(page.getByRole('button', { name: dayTitle(week(1), 'pl') })).toHaveCount(0);
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: start.x - 10, y: start.y }],
      });
      await new Promise((resolve) => setTimeout(resolve, 150));
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect.poll(async () => (await middle(page, 'day-' + today)).x).toBeCloseTo(start.x, 0);
      await expect(page.getByTestId('week-' + today)).toBeVisible();
      expect(new Set(reads)).toEqual(new Set([today]));

      await page.getByTestId('day-2026-12-18').tap();
      await expect(page.getByTestId('week-2026-12-18')).toBeVisible();
      await expect(page.getByTestId('day-2026-12-18')).toHaveAttribute('aria-pressed', 'true');
      await swipe(touch, await middle(page, 'day-2026-12-18'), -200);
      await expect(page.getByTestId('week-2026-12-25')).toBeVisible();
      await page.getByTestId('day-2026-12-25').tap();
      const sheet = page.getByTestId('calendar-sheet');
      await expect(sheet).toBeVisible();
      await sheet.getByRole('button', { name: t.day.today, exact: true }).tap();
      await expect(page.getByTestId('week-' + today)).toBeVisible();
      await expect.poll(async () => (await middle(page, 'day-' + today)).x).toBeCloseTo(start.x, 0);
      await expect(day).toHaveAttribute('aria-pressed', 'true');
    });

    test('counts quick swipes and ignores the late answer of a skipped week', async ({ page }) => {
      const { touch, reads, gates } = await open(page);
      let release!: () => void;
      const late = new Promise<void>((resolve) => (release = resolve));
      for (let n = 1; n < 4; n++) gates.set(week(n), late);
      const point = await middle(page, 'day-' + today);
      for (let n = 0; n < 4; n++) {
        await swipe(touch, point, -140, 10, { steps: 4, pause: 12 });
        await page.waitForTimeout(100);
      }
      await expect(page.getByTestId('week-' + week(4))).toBeVisible();
      await expect(page.getByText('Klient ' + week(4))).toBeVisible();
      release();
      await page.waitForTimeout(300);
      await expect(page.getByText('Klient ' + week(4))).toBeVisible();
      await expect(page.getByText(/^Klient /)).toHaveCount(1);
      const skipped = reads.filter((date) => date !== today && date !== week(4));
      expect(new Set(skipped).size).toBe(skipped.length);
      expect(reads.filter((date) => date === week(4))).toHaveLength(1);
    });

    test('keeps the vertical position while the new day loads', async ({ page }) => {
      const { touch, gates } = await open(page);
      let release!: () => void;
      gates.set(week(1), new Promise<void>((resolve) => (release = resolve)));
      const strip = page.getByTestId('day-scroll');
      await strip.evaluate((el) => (el.scrollTop = 50));
      const height = () => strip.evaluate((el) => el.scrollHeight);
      const before = await height();
      const y = (await middle(page, 'day-' + today)).y;
      await swipe(touch, { x: 200, y }, -180, 20);
      await expect(page.getByTestId('week-' + week(1))).toBeVisible();
      await expect(page.getByRole('progressbar', { name: t.loading })).toBeVisible();
      await expect(page.getByText(/^Klient /)).toHaveCount(0);
      expect(await scrollTop(page)).toBe(50);
      expect(Math.abs((await height()) - before)).toBeLessThanOrEqual(2);
      release();
      await expect(page.getByText('Klient ' + week(1))).toBeVisible();
      await expect(page.getByRole('progressbar', { name: t.loading })).toHaveCount(0);
      expect(await scrollTop(page)).toBe(50);
      expect((await middle(page, 'day-' + week(1))).y).toBeCloseTo(y, 0);
    });
  });
