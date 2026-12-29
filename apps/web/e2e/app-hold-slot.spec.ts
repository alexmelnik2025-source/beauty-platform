import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

const url = useAuditPreview();
const t = DICTIONARIES.ru;
const date = '2026-12-15';
const HOUR = 72;
const at = (time: string) => `${date}T${time}:00+01:00`;

type Visit = [staff: number, start: string, end: string, client: string];
async function session(
  page: Page,
  visits: Visit[],
  blocks: Record<string, unknown>[] = [],
  timeOff: object[] = [],
) {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date(date + 'T08:20:00Z'));
  const staff = ['Alexandr', 'Ilian', 'Ilya', 'Nazar'].map((displayName, i) => ({
    id: 's' + i,
    displayName,
    active: true,
    sortOrder: i,
    locationId: 'loc',
    serviceIds: ['cut'],
    days: [{ date, intervals: [{ start: '10:00', end: '19:00' }] }],
  }));
  await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: staff }));
  await page.route('**' + auditBase + '/calendar?**', (r) =>
    r.fulfill({
      json: {
        from: date,
        to: date,
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
        staff,
        timeOff,
        blocks,
        appointments: visits.map(([person, start, end, name], i) => ({
          id: 'v' + i,
          staff: staff[person],
          date,
          time: start,
          start: at(start),
          end: at(end),
          blockedUntil: at(end),
          status: 'confirmed',
          version: 1,
          service: { id: 'cut', name: 'Стрижка' },
          customer: { name },
        })),
      },
    }),
  );
  await page.goto(url());
  await expect(page.getByTestId(/^calendar-column-/)).toHaveCount(4);
  // The first render assumes the window width. All four columns fit once the grid is measured.
  await expect
    .poll(() =>
      page.getByTestId('calendar-columns').evaluate((el) => el.scrollWidth - el.clientWidth),
    )
    .toBe(0);
}

const VISITS: Visit[] = [
  [0, '10:00', '11:00', 'Анна'],
  [0, '13:45', '15:15', 'Илья'],
  [1, '12:00', '12:45', 'Роберт'],
  [1, '16:30', '17:30', 'Эдвард'],
  [2, '11:00', '12:00', 'Мария'],
  [2, '14:45', '15:45', 'Олег'],
  [3, '12:30', '13:30', 'Павел'],
];

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.use({
  locale: 'ru-RU',
  hasTouch: true,
  isMobile: true,
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
});

test.describe('hold on a free place', () => {
  let input: CDPSession;
  let finger = { x: 0, y: 0 };
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd') =>
    input.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [finger],
    });
  async function press(page: Page, person: number, place: string, minutes: number) {
    input = await page.context().newCDPSession(page);
    const free = page.getByTestId('calendar-column-s' + person).getByTestId('free-' + place);
    await free.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const box = (await free.boundingBox())!;
    finger = { x: box.x + box.width / 2, y: box.y + (minutes * HOUR) / 60 + 1 };
    await send('touchStart');
    await expect(page.getByTestId('calendar-slot')).toBeVisible();
  }
  async function move(columns: number, minutes: number, page: Page) {
    const width = (await page
      .getByTestId(/^calendar-column-/)
      .first()
      .boundingBox())!.width;
    finger = { x: finger.x + columns * width, y: finger.y + (minutes * HOUR) / 60 };
    await send('touchMove');
  }

  test('lifts one hour, carries it whole and blocks the released time', async ({ page }) => {
    await session(page, VISITS);
    const writes: unknown[] = [];
    await page.route('**' + auditBase + '/time-blocks', (r) => {
      if (r.request().method() === 'GET') return r.fallback();
      writes.push(r.request().postDataJSON());
      return r.fulfill({ status: 201, json: { id: 'block' } });
    });
    const slot = page.getByTestId('calendar-slot');
    const inColumn = (i: number) =>
      page.getByTestId('calendar-column-s' + i).getByTestId('calendar-slot');
    await press(page, 1, '12:45', 60);
    await expect(inColumn(1)).toHaveText('12:45–13:45');
    await expect(slot).toHaveCSS('border-top-style', 'dashed');
    await expect(slot).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    const lifted = (await slot.boundingBox())!;
    expect(lifted.height).toBe(HOUR);
    // The finger holds the lower edge and does not cover the block.
    expect(Math.abs(lifted.y + lifted.height - finger.y)).toBeLessThan(3);
    const time = slot.getByText('12:45–13:45');
    expect(await time.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(page.getByTestId('slot-menu')).toHaveCount(0);
    await shot(page, 'hold-1');

    await move(0, 45, page);
    await expect(inColumn(1)).toHaveText('13:30–14:30');
    const lower = (await slot.boundingBox())!;
    expect(lower.height).toBe(HOUR);
    expect(lower.y - lifted.y).toBeCloseTo(54, 0);
    // It stops at the visit of 16:30, then jumps behind it.
    await move(0, 150, page);
    await expect(inColumn(1)).toHaveText('15:30–16:30');
    await move(0, 75, page);
    await expect(inColumn(1)).toHaveText('17:30–18:30');
    await move(0, -195, page);

    await move(1, 0, page);
    // Ilya is busy from 14:45, so the nearest free hour ends there.
    await expect(inColumn(2)).toHaveText('13:45–14:45');
    await expect(slot).toHaveCount(1);
    await move(1, 0, page);
    await expect(inColumn(3)).toHaveText('14:00–15:00');
    await shot(page, 'hold-2');
    // Past the last column it stays with the last specialist.
    await move(1, 15, page);
    await expect(inColumn(3)).toHaveText('14:15–15:15');
    await send('touchEnd');

    const menu = page.getByTestId('slot-menu');
    await expect(menu).toBeVisible();
    await expect(slot).toHaveText('14:15–15:15');
    await expect(menu.getByRole('button')).toHaveText([
      t.touch.visit,
      t.blocks.add,
      t.blocks.cancel,
    ]);
    await expect(button(page, t.touch.visit)).toBeFocused();
    const card = (await menu.boundingBox())!;
    expect(Math.abs(card.x + card.width / 2 - 195)).toBeLessThan(1);
    expect(Math.abs(card.y + card.height / 2 - 422)).toBeLessThan(1);
    await shot(page, 'hold-3');
    await button(page, t.blocks.add).tap();
    await expect(button(page, t.touch.start + ' · 14:15')).toBeVisible();
    await expect(button(page, t.touch.end + ' · 15:15')).toBeVisible();
    await button(page, t.blocks.save).tap();
    await expect
      .poll(() => writes)
      .toMatchObject([{ staffId: 's3', start: at('14:15'), end: at('15:15') }]);
  });

  test('short ranges, full columns, one specialist and closing the menu', async ({ page }) => {
    // Ilian has only half an hour, Ilya nothing.
    await session(page, [
      [1, '10:00', '14:00', 'Роберт'],
      [1, '14:30', '19:00', 'Эдвард'],
      [2, '10:00', '19:00', 'Мария'],
    ]);
    const slot = page.getByTestId('calendar-slot');
    const menu = page.getByTestId('slot-menu');
    await press(page, 0, '10:00', 180);
    await expect(slot).toHaveText('12:00–13:00');
    await move(1, 0, page);
    await expect(page.getByTestId('calendar-column-s1').getByTestId('calendar-slot')).toHaveText(
      '14:00–14:30',
    );
    await move(1, 0, page);
    await expect(page.getByTestId('calendar-column-s1').getByTestId('calendar-slot')).toHaveText(
      '14:00–14:30',
    );
    await move(1, 0, page);
    await expect(page.getByTestId('calendar-column-s3').getByTestId('calendar-slot')).toHaveText(
      '12:00–13:00',
    );
    await send('touchEnd');
    await expect(menu).toBeVisible();
    await page.touchscreen.tap(20, 100);
    await expect(menu).toHaveCount(0);
    await expect(slot).toHaveCount(0);

    await page.getByTestId('calendar-filter').getByRole('button', { name: 'Nazar' }).tap();
    await expect(page.getByTestId(/^calendar-column-/)).toHaveCount(1);
    // Near the end of the day the lifted hour moves without a dead stretch.
    await press(page, 3, '10:00', 525);
    await expect(slot).toHaveText('17:45–18:45');
    await move(0, -30, page);
    await expect(slot).toHaveText('17:15–18:15');
    await send('touchEnd');
    await expect(menu).toBeVisible();
    // The dialog listens to the keyboard once it has taken the focus.
    await expect(button(page, t.touch.visit)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(slot).toHaveCount(0);
    // The keyboard and a screen reader get the first hour of the range.
    await page.getByTestId('free-10:00').press('Enter');
    await expect(slot).toHaveText('10:00–11:00');
    await button(page, t.blocks.cancel).click();
    await expect(slot).toHaveCount(0);
  });
});

test('a day off for one specialist keeps the calendar within working hours', async ({ page }) => {
  await session(page, VISITS.slice(0, 1), [
    {
      id: 'off',
      staffId: 's2',
      date,
      reason: '',
      version: 1,
      start: at('00:00'),
      end: new Date(Date.parse(at('00:00')) + 24 * 3600_000).toISOString(),
    },
  ]);
  const free = page.getByTestId('calendar-column-s0').getByTestId('free-11:00');
  const column = page.getByTestId('calendar-column-s2');
  await expect(free).toBeVisible();
  const box = (await column.boundingBox())!;
  // 10:00-19:00 and the header, not the whole day.
  expect(box.height).toBeLessThan(HOUR * 11);
  await expect(column.getByRole('button', { name: /00:00–24:00/ })).toHaveCount(1);
  await expect(column.getByTestId(/^free-/)).toHaveCount(0);
  await shot(page, 'day-off');
});

test('a day off opens on a tap or a hold and is removed', async ({ page }) => {
  const off = {
    id: 'off',
    staffId: 's2',
    start: at('00:00'),
    end: new Date(Date.parse(at('00:00')) + 3 * 24 * 3600_000).toISOString(),
  };
  const timeOff: object[] = [off];
  await session(page, VISITS.slice(0, 1), [], timeOff);
  const removed: string[] = [];
  await page.route('**' + auditBase + '/staff/s2/time-off/off', (r) => {
    removed.push(r.request().method());
    timeOff.length = 0;
    return r.fulfill({ status: 204 });
  });
  const column = page.getByTestId('calendar-column-s2');
  const day = column.getByRole('button', { name: new RegExp(t.touch.absence) });
  const menu = page.getByTestId('day-off-menu');
  await day.click({ position: { x: 20, y: 100 } });
  await expect(menu).toContainText('Ilya · ' + t.touch.absence);
  // All days of the absence go at once, so the question names them.
  await expect(menu).toContainText('15.12–17.12');
  await shot(page, 'day-off-menu');
  await button(page, t.blocks.cancel).click();
  await expect(menu).toHaveCount(0);
  const box = (await day.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 100);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await expect(menu).toBeVisible();
  await button(page, t.blocks.remove).click();
  await expect(menu).toHaveCount(0);
  await expect(day).toHaveCount(0);
  await expect(column.getByTestId('free-10:00')).toBeVisible();
  expect(removed).toEqual(['DELETE']);
});

test('a whole blocked day opens as a whole day and can get hours again', async ({ page }) => {
  await session(
    page,
    [],
    [
      {
        id: 'day',
        staffId: 's2',
        date,
        reason: 'Отпуск',
        version: 1,
        start: at('00:00'),
        end: '2026-12-16T00:00:00+01:00',
      },
    ],
  );
  await page
    .getByTestId('calendar-column-s2')
    .getByRole('button', { name: /00:00–24:00/ })
    .click({ position: { x: 20, y: 100 } });
  const whole = button(page, t.touch.wholeDay);
  await expect(whole).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel(t.touch.optionalReason)).toHaveValue('Отпуск');
  await expect(button(page, t.schedule.remove)).toBeVisible();
  await shot(page, 'whole-day-form');
  await whole.click();
  await expect(button(page, t.touch.start + ' · 12:00')).toBeVisible();
  await expect(button(page, t.touch.end + ' · 13:00')).toBeVisible();
});

test('blocked time and the visit under it stand side by side', async ({ page }) => {
  await session(
    page,
    [
      [0, '12:00', '13:00', 'Анна'],
      [0, '16:30', '17:30', 'Эдвард'],
      [1, '12:00', '12:45', 'Роберт'],
      [2, '14:45', '15:45', 'Олег'],
    ],
    [
      {
        id: 'block',
        staffId: 's0',
        date,
        reason: '',
        version: 1,
        start: at('13:00'),
        end: at('18:00'),
      },
    ],
  );
  const column = page.getByTestId('calendar-column-s0');
  const block = column.getByRole('button', { name: /13:00–18:00/ });
  const visit = column.getByTestId('calendar-visit-v1');
  await visit.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect(block.getByText('13:00', { exact: true })).toBeVisible();
  await expect(visit.getByText('16:30', { exact: true })).toBeVisible();
  const lane = (await column.boundingBox())!;
  const left = (await block.boundingBox())!;
  const right = (await visit.boundingBox())!;
  expect(Math.abs(left.x - lane.x)).toBeLessThan(2);
  expect(Math.abs(right.x - (lane.x + lane.width / 2))).toBeLessThan(1);
  expect(Math.abs(right.width - lane.width / 2)).toBeLessThan(1);
  expect(left.x + left.width).toBeLessThanOrEqual(right.x + 0.5);
  // Touching the block does not make the earlier visit narrower.
  expect((await column.getByTestId('calendar-visit-v0').boundingBox())!.width).toBeCloseTo(
    lane.width,
    0,
  );
  await shot(page, 'hold-4');

  const moves: unknown[] = [];
  await page.route('**' + auditBase + '/appointments/v1/reschedule', (r) => {
    moves.push(r.request().postDataJSON());
    return r.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN' } } });
  });
  const x = right.x + right.width - 4;
  const y = right.y + 20;
  // The finger stays on the visit: from its narrow lane this is not yet the next column.
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 18, { steps: 3 });
  const lifted = column.getByTestId('calendar-lifted');
  await expect(lifted).toContainText('16:15–17:15');
  await page.mouse.move(x + lane.width, y, { steps: 3 });
  await expect(page.getByTestId('calendar-column-s1').getByTestId('calendar-lifted')).toContainText(
    '16:30–17:30',
  );
  await page.mouse.up();
  await expect.poll(() => moves).toEqual([{ start: at('16:30'), version: 1, staffId: 's1' }]);
  await button(page, t.visit.close).click();

  await page.route('**' + auditBase + '/appointments/v1', (r) =>
    r.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } }),
  );
  await block.tap({ position: { x: 15, y: 60 } });
  await expect(button(page, t.touch.end + ' · 18:00')).toBeVisible();
});

test('a day off and a block of the whole salon leave the visits visible and open', async ({
  page,
}) => {
  await session(
    page,
    [
      [0, '12:00', '13:00', 'Анна'],
      [1, '12:00', '12:45', 'Роберт'],
    ],
    [{ id: 'all', staffId: null, date, version: 1, start: at('11:30'), end: at('14:00') }],
    [{ id: 'off', staffId: 's1', start: at('10:00'), end: at('19:00') }],
  );
  const opened: string[] = [];
  await page.route('**' + auditBase + '/appointments/v*', (r) => {
    opened.push(new URL(r.request().url()).pathname.split('/').pop()!);
    return r.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } });
  });
  // The day off, the block and the visit share the column of the second specialist.
  const visit = page.getByTestId('calendar-column-s1').getByTestId('calendar-visit-v1');
  await visit.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const lane = (await page.getByTestId('calendar-column-s1').boundingBox())!;
  const box = (await visit.boundingBox())!;
  expect(box.x).toBeCloseTo(lane.x + (lane.width * 2) / 3, 0);
  expect(box.width).toBeCloseTo(lane.width / 3, 0);
  // Nothing lies over any part of the card.
  expect(
    await visit.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [0.1, 0.5, 0.9].every((k) =>
        el.contains(document.elementFromPoint(r.x + r.width * k, r.y + r.height * k)),
      );
    }),
  ).toBe(true);
  await visit.tap({ position: { x: 10, y: 12 } });
  await expect.poll(() => opened).toContain('v1');
});

test.describe('a block pulled over visits', () => {
  const block = {
    id: 'block',
    staffId: 's0',
    date,
    reason: 'Обед',
    version: 4,
    start: at('13:00'),
    end: at('14:00'),
  };
  const visits: Visit[] = [
    [0, '14:30', '15:30', 'Анна'],
    [1, '13:00', '14:00', 'Роберт'],
  ];
  const b = t.blocks;
  const card = (page: Page, person: number) =>
    page
      .getByTestId('calendar-column-s' + person)
      .getByRole('button', { name: /^Блокировка|Обед/ });

  /** Refuses without the flag. `lost`: the first allowed change gets no answer. */
  async function server(page: Page, rows: (typeof block)[], lost = false) {
    const sent: Record<string, unknown>[] = [];
    await page.route('**' + auditBase + '/time-blocks/block', (r) => {
      const body = r.request().postDataJSON();
      sent.push(body);
      if (!body.allowAppointments)
        return r.fulfill({
          status: 409,
          json: { affectedCount: 1, error: { code: 'APPOINTMENTS_IN_THE_WAY' } },
        });
      if (lost && sent.length === 2) return r.abort();
      const { allowAppointments: _, ...changes } = body;
      rows[0] = { ...rows[0]!, ...changes, version: 5 };
      return r.fulfill({ json: rows[0] });
    });
    return sent;
  }
  async function pull(page: Page, name: RegExp, dy: number, columns = 0) {
    const control = page.getByTestId('calendar-column-s0').getByRole('button', { name });
    await control.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const box = (await control.boundingBox())!;
    const width = (await page.getByTestId('calendar-column-s0').boundingBox())!.width;
    const x = box.x + 20;
    const y = box.y + 5;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + columns * width, y + (dy * HOUR) / 60, { steps: 6 });
    await page.mouse.up();
  }
  const resize = new RegExp('^' + t.touch.resize + ' · Обед');
  const text = (page: Page) => page.getByText(fill(b.visitsText, { count: '1' }), { exact: true });

  test('resizing asks, goes back to the old length and covers after a yes', async ({ page }) => {
    const rows = [{ ...block }];
    await session(page, visits, rows);
    const sent = await server(page, rows);
    const column = page.getByTestId('calendar-column-s0');
    await pull(page, resize, 90);
    await expect(page.getByText(b.visitsTitle, { exact: true })).toBeVisible();
    await expect(text(page)).toBeVisible();
    await button(page, b.goBack).click();
    await expect(text(page)).toHaveCount(0);
    await expect(column.getByRole('button', { name: /13:00–14:00$/ }).first()).toBeVisible();
    await expect(column.getByRole('button', { name: /13:00–15:30/ })).toHaveCount(0);
    expect(rows[0]!.version).toBe(4);

    await pull(page, resize, 90);
    await button(page, b.blockAnyway).click();
    await expect(column.getByRole('button', { name: /13:00–15:30/ })).toBeVisible();
    const change = { version: 4, end: at('15:30') };
    expect(sent).toEqual([change, change, { ...change, allowAppointments: true }]);
    // The visit stands next to the block and can be made shorter, but not longer or moved.
    const visit = column.getByTestId('calendar-visit-v0');
    const lane = (await column.boundingBox())!;
    await expect
      .poll(async () => (await visit.boundingBox())!.x)
      .toBeCloseTo(lane.x + lane.width / 2, 0);
    await visit.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot(page, 'block-grid');
  });

  test('a covered visit gets shorter, but not longer or later inside the block', async ({
    page,
  }) => {
    await session(page, visits, [{ ...block, end: at('18:00') }]);
    const sent: unknown[] = [];
    await page.route('**' + auditBase + '/appointments/v0/reschedule', (r) => {
      sent.push(r.request().postDataJSON());
      return r.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
    });
    const handle = new RegExp('^' + t.touch.resize + ' · Стрижка');
    const card = /^14:30 .*Стрижка$/;
    for (const [name, dy] of [
      [handle, 30],
      [card, 30],
    ] as const) {
      await pull(page, name, dy);
      await expect(page.getByText(t.touch.overlap, { exact: true })).toBeVisible();
      await button(page, t.visit.close).click();
    }
    expect(sent).toEqual([]);
    await pull(page, handle, -30);
    await expect
      .poll(() => sent)
      .toEqual([{ start: at('14:30'), version: 1, durationMinutes: 30 }]);
  });

  test('moving to another specialist repeats the agreed change after a lost answer', async ({
    page,
  }) => {
    const rows = [{ ...block }];
    await session(page, visits, rows);
    const sent = await server(page, rows, true);
    const name = /Обед 13:00–14:00$/;
    await pull(page, name, 0, 1);
    await expect(text(page)).toBeVisible();
    await button(page, b.blockAnyway).click();
    await expect(page.getByText(t.error.network, { exact: true }).first()).toBeVisible();
    await expect(card(page, 0).first()).toBeVisible();
    await button(page, t.visit.close).click();
    await pull(page, name, 0, 1);
    await expect(card(page, 1).first()).toBeVisible();
    await expect(card(page, 0)).toHaveCount(0);
    await expect(text(page)).toHaveCount(0);
    expect(sent).toHaveLength(3);
    expect(sent[1]).toEqual({ ...sent[0], allowAppointments: true });
    expect(sent[2]).toEqual(sent[1]);
    expect(sent[2]).toMatchObject({ version: 4, staffId: 's1' });
  });
});
