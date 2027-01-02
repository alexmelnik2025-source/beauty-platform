import { test, expect, type Locator, type Page } from '@playwright/test';
import { installAuditSession, auditBase } from './audit-business';
import { serveApp } from './mobile-app';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { gridEditCancelled } from '../../mobile-business/src/calendarGridWords';
import { dayTitle } from '../../mobile-business/src/day';
import { openWeek } from './calendar-panel';

const date = '2026-12-03';

async function installCalendar(page: Page, getBlocks: () => unknown[] = () => []) {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date(date + 'T07:00:00Z'));
  const staff = {
    id: 'staff',
    active: true,
    displayName: 'Anna',
    days: [
      {
        date,
        intervals: [
          { start: '09:00', end: '12:00' },
          { start: '12:30', end: '13:00' },
        ],
      },
    ],
  };
  await page.route('**' + auditBase + '/staff', (r) =>
    r.fulfill({ json: [staff, { ...staff, id: 'other', displayName: 'Ola' }] }),
  );
  const visit = {
    id: 'visit',
    staff,
    service: { id: 's', name: 'Cut' },
    date,
    customer: { name: 'Ewa' },
    wishes: { drinkName: 'Espresso' },
    time: '11:00',
    start: date + 'T11:00:00+01:00',
    end: date + 'T11:30:00+01:00',
    status: 'confirmed',
    version: 3,
  };
  await page.route('**' + auditBase + '/calendar?**', (r) => {
    const url = new URL(r.request().url());
    return r.fulfill({
      json: {
        from: url.searchParams.get('from'),
        to: url.searchParams.get('to'),
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 10 },
        staff: [staff, { ...staff, id: 'other', displayName: 'Ola' }],
        timeOff: [],
        appointments: [visit],
        blocks: getBlocks(),
      },
    });
  });
  return visit;
}

async function slide(
  page: Page,
  control: Locator,
  offset: number,
  distance: number,
  touch: boolean,
) {
  await control.scrollIntoViewIfNeeded();
  const box = (await control.boundingBox())!;
  const x = box.x + 10,
    y = box.y + offset;
  if (!touch) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + distance, { steps: 8 });
    await page.mouse.up();
    return;
  }
  const input = await page.context().newCDPSession(page);
  try {
    await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    // The calendar locks scrolling once the hold has been recognized.
    await expect(page.getByTestId('day-scroll')).toHaveCSS('overflow-y', 'hidden');
    await input.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: y + distance }],
    });
    await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await input.detach();
  }
}

for (const locale of ['pl', 'en'] as const)
  for (const width of [320, 390]) {
    test.describe(locale + ' ' + width, () => {
      test.use({ locale, hasTouch: true, isMobile: true, viewport: { width, height: 800 } });
      test('hold a place, save a block, resize and recover from a conflict', async ({ page }) => {
        const t = DICTIONARIES[locale];
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        let block:
          | {
              id: string;
              staffId: string;
              start: string;
              end: string;
              version: number;
              date: string;
              reason: string;
            }
          | undefined;
        await installCalendar(page, () => (block ? [block] : []));
        const writes: unknown[] = [];
        await page.route('**' + auditBase + '/time-blocks', async (r) => {
          if (r.request().method() === 'GET') return r.fallback();
          const body = r.request().postDataJSON();
          writes.push(body);
          block = { ...body, date, id: 'block', version: 1 };
          await r.fulfill({ json: block, status: 201 });
        });
        await page.route('**' + auditBase + '/time-blocks/block', async (r) => {
          const body = r.request().postDataJSON();
          writes.push(body);
          if (writes.length === 3)
            return r.fulfill({ status: 409, json: { error: { code: 'APPOINTMENTS_IN_THE_WAY' } } });
          block = { ...block!, ...body, version: 2 };
          await r.fulfill({ json: block });
        });
        const app = await serveApp('mobile-business');
        try {
          await page.goto(app.url);
          const toggle = button(t.navigation.specialist + ': ' + t.navigation.allStaff);
          await expect(toggle).toBeVisible();
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
          await expect(toggle).toHaveAttribute('aria-pressed', 'true');
          await page.getByTestId('calendar-filter').getByRole('button', { name: 'Anna' }).click();
          const free = page.getByTestId('free-09:00');
          await free.click({ position: { x: 10, y: 20 } });
          await expect(button(t.touch.visit)).toBeVisible();
          await expect(button(t.blocks.add)).toBeVisible();
          await expect(button(t.touch.absence)).toHaveCount(0);
          await button(t.blocks.cancel).click();
          await slide(page, free, 48, 36, width === 320);
          await expect(page.getByText('09:10–10:10', { exact: true })).toBeVisible();
          await button(t.blocks.add).click();
          await button(t.touch.start + ' · 09:10').click();
          await button(t.touch.minutes + ' 20').click();
          await expect(button(t.touch.end + ' · 10:20')).toBeVisible();
          await button(t.salon.save).dblclick();
          await expect(page.getByText(t.touch.saved, { exact: true })).toBeVisible();
          expect(writes).toHaveLength(1);
          expect(writes[0]).toMatchObject({
            staffId: 'staff',
            start: date + 'T09:20:00+01:00',
            end: date + 'T10:20:00+01:00',
          });
          const handle = button(t.touch.resize + ' · ' + t.blocks.title);
          await slide(page, handle, 6, 12, width === 320);
          await expect.poll(() => block?.end).toBe(date + 'T10:30:00+01:00');
          // A new block version replaces the handle. Wait for the saved card, not its drag preview.
          await expect(button(t.blocks.title + ' 09:20–10:30')).toContainText('09:20 ·');
          await slide(page, handle, 6, 12, width === 320);
          await expect(page.getByText(t.blocks.visitsTextUnknown, { exact: true })).toBeVisible();
          expect(writes[2]).toMatchObject({ version: 2, end: date + 'T10:40:00+01:00' });
          await button(t.blocks.goBack).click();
          await expect(button(t.blocks.title + ' 09:20–10:30')).toBeVisible();
          await openWeek(page);
          await button(t.week.open).click();
          await expect(
            page.getByRole('button', { name: new RegExp(dayTitle(date, locale)) }),
          ).toHaveCount(1);
          await page.getByTestId('load-' + date + '-11').click();
          await page.route('**' + auditBase + '/appointments/visit/reschedule', (route) => {
            writes.push(route.request().postDataJSON());
            return route.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN' } } });
          });
          // The handle is already visible before the day jumps to 11:00.
          // Wait for that scroll before slide measures the touch coordinates.
          await expect
            .poll(() => page.getByTestId('day-scroll').evaluate((day) => day.scrollTop))
            .toBeGreaterThan(0);
          await slide(page, button(t.touch.resize + ' · Cut'), 6, 12, width === 320);
          await expect(page.getByText(t.newVisit.problem.taken, { exact: true })).toBeVisible();
          expect(writes).toHaveLength(4);
          expect(writes[3]).toEqual({
            start: date + 'T11:00:00+01:00',
            version: 3,
            durationMinutes: 40,
          });
          const visit = page.getByTestId('calendar-visit-visit');
          await expect(visit).toContainText('11:00–11:30');
          await expect(visit.getByRole('button', { name: /^11:00 .*Cut$/ })).toBeVisible();
        } finally {
          app.server.close();
        }
      });
    });
  }

test.describe('calendar gesture boundaries', () => {
  test.use({ locale: 'pl', hasTouch: true, isMobile: true, viewport: { width: 320, height: 640 } });
  const t = DICTIONARIES.pl;

  test('a held visit follows the finger and checks the destination before moving', async ({
    page,
  }) => {
    const visit = await installCalendar(page, () => [
      {
        id: 'busy',
        staffId: 'other',
        start: date + 'T11:00:00+01:00',
        end: date + 'T11:30:00+01:00',
      },
    ]);
    const moves: unknown[] = [];
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**' + auditBase + '/appointments/visit/reschedule', async (route) => {
      const body = route.request().postDataJSON();
      moves.push(body);
      await pending;
      visit.staff = { ...visit.staff, id: body.staffId, displayName: 'Ola' };
      visit.start = body.start;
      visit.end = date + 'T10:30:00+01:00';
      visit.time = '10:00';
      return route.fulfill({ json: visit });
    });
    await page.route('**' + auditBase + '/appointments/visit', (r) =>
      r.fulfill({
        json: { ...visit, durationMinutes: 30, priceGrosze: null, tipGrosze: 0, customer: null },
      }),
    );
    const app = await serveApp('mobile-business');
    const input = await page.context().newCDPSession(page);
    try {
      await page.goto(app.url);
      const source = page.getByTestId('calendar-column-staff').getByTestId('calendar-visit-visit');
      const target = page.getByTestId('calendar-column-other');
      const lifted = page.getByTestId('calendar-lifted');
      const drag = async (dy: number, cancel = false) => {
        await source.scrollIntoViewIfNeeded();
        const from = (await source.boundingBox())!;
        const original = await source.elementHandle();
        const y = from.y + 9;
        await input.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x: from.x + 30, y }],
        });
        await expect(lifted).toContainText('11:00–11:30');
        for (const text of ['Ewa', 'Cut', 'Espresso'])
          await expect(lifted.getByText(text)).toBeVisible();
        await expect(page.getByText('Ewa', { exact: true })).toHaveCount(1);
        // The grid replaces the initial window width with its measured width during the hold.
        const to = (await target.boundingBox())!;
        await input.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: to.x + 30, y: y + dy }],
        });
        await expect
          .poll(async () =>
            Math.abs((await lifted.boundingBox())!.x - (await target.boundingBox())!.x),
          )
          .toBeLessThan(5);
        expect(
          await original.evaluate((el) => el.isConnected && getComputedStyle(el).opacity === '0'),
        ).toBe(true);
        await expect(page.getByText('Ewa', { exact: true })).toHaveCount(1);
        await input.send('Input.dispatchTouchEvent', {
          type: cancel ? 'touchCancel' : 'touchEnd',
          touchPoints: [],
        });
        await expect(lifted).toHaveCount(0);
      };
      await expect(source.getByRole('button').first()).toHaveCSS('user-select', 'none');
      await drag(-72, true);
      await expect(page.getByRole('alert')).toHaveText(gridEditCancelled(t));
      await expect(source).toContainText('11:00–11:30');
      await expect(source).toHaveCSS('opacity', '1');
      expect(moves).toHaveLength(0);
      await page.getByRole('button', { name: t.visit.close, exact: true }).click();
      await drag(0);
      await expect(page.getByText(t.touch.overlap)).toBeVisible();
      expect(moves).toHaveLength(0);
      await page.getByRole('button', { name: t.visit.close, exact: true }).click();
      await drag(-72);
      const moved = target.getByTestId('calendar-visit-visit');
      await expect(moved).toContainText('10:00–10:30');
      await expect(source).toHaveCount(0);
      await expect(page.getByText('Ewa', { exact: true })).toHaveCount(1);
      await expect
        .poll(() => moves)
        .toEqual([{ start: date + 'T10:00:00+01:00', version: 3, staffId: 'other' }]);
      const refreshed = page.waitForResponse('**' + auditBase + '/calendar?**');
      release();
      await refreshed;
      await expect(moved).toHaveCSS('pointer-events', 'auto');
      await expect(moved).toContainText('10:00–10:30');
      await moved.tap({ position: { x: 30, y: 9 } });
      await expect(page.getByRole('heading', { name: '10:00–10:30' })).toBeVisible();
    } finally {
      release();
      await input.detach();
      app.server.close();
    }
  });

  test('release outside a free interval takes the nearest free hour and opens a centred menu', async ({
    page,
  }) => {
    await installCalendar(page);
    const app = await serveApp('mobile-business');
    try {
      await page.goto(app.url);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.getByTestId('calendar-filter').getByRole('button', { name: 'Anna' }).click();
      const last = page.getByTestId('free-12:30');
      // Keep the tap near the bottom of the visible scroll area. Enlarge the actual
      // menu text even on Chromium builds that ignore mobile text autosizing.
      await page.addStyleTag({
        content: '[role="button"] [dir="auto"] { font-size: 130% !important }',
      });
      await last.evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await last.tap({ position: { x: 10, y: 24 } });
      await expect(button(t.touch.visit)).toHaveCount(0);
      await slide(page, last, 24, 0, true);
      for (const name of [t.touch.visit, t.blocks.add, t.blocks.cancel]) {
        await expect(button(name)).toBeInViewport({ ratio: 1 });
      }
      const menu = (await page.getByTestId('slot-menu').boundingBox())!;
      expect(Math.abs(menu.x + menu.width / 2 - 160)).toBeLessThan(1);
      expect(Math.abs(menu.y + menu.height / 2 - 320)).toBeLessThan(1);
      await button(t.blocks.cancel).click();
      for (const [start, offset, delta, range] of [
        ['12:30', 12, 120, '12:30–13:00'],
        ['11:30', 12, 0, '11:30–12:00'],
        ['11:30', 12, 120, '12:30–13:00'],
        ['11:30', 12, -60, '09:50–10:50'],
        ['09:00', 3, -120, '09:00–10:00'],
      ] as const) {
        await slide(page, page.getByTestId('free-' + start), offset, delta, false);
        await expect(page.getByText(range, { exact: true })).toBeVisible();
        await button(t.blocks.cancel).click();
      }
    } finally {
      app.server.close();
    }
  });

  test('a quick swipe scrolls and switching staff cancels a held selection', async ({ page }) => {
    await installCalendar(page);
    const app = await serveApp('mobile-business');
    const input = await page.context().newCDPSession(page);
    try {
      await page.goto(app.url);
      await page.getByTestId('calendar-filter').getByRole('button', { name: 'Anna' }).click();
      const free = page.getByTestId('free-09:00');
      await free.scrollIntoViewIfNeeded();
      const box = (await free.boundingBox())!;
      const point = { x: box.x + 10, y: box.y + 100 };
      // A fling can keep moving the grid after touchEnd. Arm the listener before
      // the swipe so even a short scroll finishes before the next hold is aimed.
      const swipe = await free.evaluateHandle((slot) => ({
        ended: new Promise<void>((resolve) => {
          function onEnd(event: Event) {
            if (event.target instanceof Element && event.target.contains(slot)) {
              document.removeEventListener('scrollend', onEnd, true);
              resolve();
            }
          }
          document.addEventListener('scrollend', onEnd, true);
        }),
      }));
      await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await input.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: point.x, y: point.y - 80 }],
      });
      await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await swipe.evaluate(({ ended }) => ended);
      await expect.poll(async () => (await free.boundingBox())!.y).toBeLessThan(box.y);
      await expect(page.getByRole('button', { name: t.touch.visit, exact: true })).toHaveCount(0);

      await free.scrollIntoViewIfNeeded();
      const bounds = (await free.boundingBox())!;
      await input.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: bounds.x + 10, y: bounds.y + 96 }],
      });
      await expect(page.getByText('09:20–10:20', { exact: true })).toBeVisible();
      // Activate the staff switch independently of the finger held on Anna's grid.
      const other = page
        .getByTestId('calendar-filter')
        .getByRole('button', { name: t.navigation.specialist + ': Ola', exact: true });
      await other.press('Enter');
      await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(
        page.getByRole('button', { name: t.navigation.specialist + ': Ola' }),
      ).toBeVisible();
      await expect(page.getByText('09:20–10:20', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: t.touch.visit, exact: true })).toHaveCount(0);
      // Releasing the old slot must not click the staff filter now under the finger.
      await expect(other).toHaveAttribute('aria-pressed', 'true');
      await expect(free).toHaveCount(1);
      await expect(free).toHaveAccessibleName(t.touch.free + ' 09:00–12:00');
    } finally {
      await input.detach();
      app.server.close();
    }
  });
});

test.describe('saved calendar changes', () => {
  test.use({ locale: 'pl', isMobile: true, viewport: { width: 390, height: 844 } });
  for (const kind of ['visit', 'block']) {
    for (const problem of ['disconnect', 'poll']) {
      test(kind + ' keeps the saved duration after ' + problem, async ({ page }) => {
        const t = DICTIONARIES.pl;
        await page.clock.install();
        const block = {
          id: 'rest',
          staffId: 'staff',
          date,
          reason: 'Lunch',
          version: 1,
          start: date + 'T10:00:00+01:00',
          end: date + 'T10:30:00+01:00',
        };
        const visit = await installCalendar(page, () => [block]);
        const isVisit = kind === 'visit';
        const item = isVisit ? visit : block;
        const hour = isVisit ? '11' : '10';
        const path = isVisit ? '/appointments/visit/reschedule' : '/time-blocks/rest';
        let saved = false;
        await page.route('**' + auditBase + path, (route) => {
          saved = true;
          return route.fulfill({
            json: {
              ...item,
              version: item.version + 1,
              end: date + 'T' + hour + ':40:00+01:00',
              durationMinutes: 40,
            },
          });
        });
        let reads = 0;
        let release!: () => void;
        const delayed = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route('**' + auditBase + '/calendar?**', async (route) => {
          if (!saved) return route.fallback();
          reads++;
          if (reads === 1) {
            if (problem === 'disconnect') return route.abort();
            await delayed;
            return route.abort();
          }
          if (problem === 'poll') await delayed;
          return route.fallback();
        });
        const app = await serveApp('mobile-business');
        try {
          await page.goto(app.url);
          await page.getByTestId('calendar-filter').getByRole('button', { name: 'Anna' }).click();
          const handle = page.getByRole('button', {
            name: t.touch.resize + ' · ' + (isVisit ? 'Cut' : 'Lunch'),
            exact: true,
          });
          await expect(handle).toBeVisible();
          await page.clock.fastForward(21000);
          await slide(page, handle, 6, 12, false);
          await expect.poll(() => reads).toBe(1);
          if (problem === 'poll') {
            await page.clock.fastForward(10000);
            await expect.poll(() => reads).toBe(2);
          }
          const card = isVisit
            ? page.getByTestId('calendar-visit-visit')
            : page.getByRole('button', { name: /Lunch 10:00–10:40/ });
          await expect(card).toHaveCSS('pointer-events', 'auto');
          if (isVisit) await expect(card).toContainText('11:00–11:40');
          await expect(page.getByTestId('free-' + hour + ':40')).toBeVisible();
          item.version += 2;
          item.end = date + 'T' + hour + ':50:00+01:00';
          release();
          if (problem === 'disconnect') await page.clock.fastForward(10000);
          if (isVisit) await expect(card).toContainText('11:00–11:50');
          else await expect(page.getByRole('button', { name: /Lunch 10:00–10:50/ })).toBeVisible();
        } finally {
          release();
          app.server.close();
        }
      });
    }
  }
});
