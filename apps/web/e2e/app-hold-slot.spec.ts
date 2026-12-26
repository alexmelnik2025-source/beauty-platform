import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

const url = useAuditPreview();
const t = DICTIONARIES.ru;
const date = '2026-12-15';
const HOUR = 72;
const at = (time: string) => `${date}T${time}:00+01:00`;

type Visit = [staff: number, start: string, end: string, client: string];
async function session(page: Page, visits: Visit[], blocks: Record<string, unknown>[] = []) {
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
        timeOff: [],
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
    await expect(inColumn(1)).toHaveText('13:45–14:45');
    await expect(slot).toHaveCSS('border-top-style', 'dashed');
    await expect(slot).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    const lifted = (await slot.boundingBox())!;
    expect(lifted.height).toBe(HOUR);
    const time = slot.getByText('13:45–14:45');
    expect(await time.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(page.getByTestId('slot-menu')).toHaveCount(0);
    await shot(page, 'hold-1');

    await move(0, 45, page);
    await expect(inColumn(1)).toHaveText('14:30–15:30');
    const lower = (await slot.boundingBox())!;
    expect(lower.height).toBe(HOUR);
    expect(lower.y - lifted.y).toBeCloseTo(54, 0);
    // It stops at the visit of 16:30, then jumps behind it.
    await move(0, 75, page);
    await expect(inColumn(1)).toHaveText('15:30–16:30');
    await move(0, 75, page);
    await expect(inColumn(1)).toHaveText('17:30–18:30');
    await move(0, -150, page);

    await move(1, 0, page);
    // Ilya is busy from 14:45, so the nearest free hour ends there.
    await expect(inColumn(2)).toHaveText('13:45–14:45');
    await expect(slot).toHaveCount(1);
    await move(1, 0, page);
    await expect(inColumn(3)).toHaveText('14:30–15:30');
    await shot(page, 'hold-2');
    // Past the last column it stays with the last specialist.
    await move(1, 15, page);
    await expect(inColumn(3)).toHaveText('14:45–15:45');
    await send('touchEnd');

    const menu = page.getByTestId('slot-menu');
    await expect(menu).toBeVisible();
    await expect(slot).toHaveText('14:45–15:45');
    await expect(menu.getByRole('button')).toHaveText([
      t.touch.visit,
      t.blocks.add,
      t.touch.absence,
      t.blocks.cancel,
    ]);
    await expect(button(page, t.touch.visit)).toBeFocused();
    const card = (await menu.boundingBox())!;
    expect(Math.abs(card.x + card.width / 2 - 195)).toBeLessThan(1);
    expect(Math.abs(card.y + card.height / 2 - 422)).toBeLessThan(1);
    await shot(page, 'hold-3');
    await button(page, t.blocks.add).tap();
    await expect(button(page, t.touch.start + ' · 14:45')).toBeVisible();
    await expect(button(page, t.touch.end + ' · 15:45')).toBeVisible();
    await button(page, t.blocks.save).tap();
    await expect
      .poll(() => writes)
      .toMatchObject([{ staffId: 's3', start: at('14:45'), end: at('15:45') }]);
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
    await expect(slot).toHaveText('13:00–14:00');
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
      '13:00–14:00',
    );
    await send('touchEnd');
    await expect(menu).toBeVisible();
    await page.touchscreen.tap(20, 100);
    await expect(menu).toHaveCount(0);
    await expect(slot).toHaveCount(0);

    await page.getByTestId('calendar-filter').getByRole('button', { name: 'Nazar' }).tap();
    await expect(page.getByTestId(/^calendar-column-/)).toHaveCount(1);
    // The day ends at 19:00. The lifted hour moves up from there without a dead stretch.
    await press(page, 3, '10:00', 525);
    await expect(slot).toHaveText('18:00–19:00');
    await move(0, -30, page);
    await expect(slot).toHaveText('17:30–18:30');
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
