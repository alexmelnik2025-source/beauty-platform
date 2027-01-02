import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
test.use({
  viewport: { width: 320, height: 720 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
});
const date = '2027-01-05';
const start = date + 'T12:00:00+01:00';

async function open(page: Page, conflict = false) {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date(date + 'T06:00:00Z'));
  const staff = Array.from({ length: 8 }, (_, i) => ({
    id: 's' + i,
    displayName: 'Anna ' + i,
    active: true,
    locationId: 'loc',
    sortOrder: i,
    days: [{ date, intervals: [{ start: '08:00', end: '21:00' }] }],
  }));
  const original = {
    id: 'visit',
    locationId: 'loc',
    date,
    start,
    time: '12:00',
    end: date + 'T13:00:00+01:00',
    durationMinutes: 60,
    staff: staff[0],
    version: 3,
    status: 'confirmed',
    service: { id: 'cut', name: 'Cut' },
    customer: { id: 'c', name: 'Ewa' },
    priceGrosze: 8000,
    paidAt: null,
    tipGrosze: 0,
    awaitingApproval: false,
  };
  let visit = { ...original };
  const writes: unknown[] = [];
  await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: staff }));
  await page.route('**' + auditBase + '/calendar?**', (r) =>
    r.fulfill({
      json: {
        from: date,
        to: date,
        location: { id: 'loc', timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
        staff,
        appointments: [visit],
        blocks: [],
        timeOff: [],
      },
    }),
  );
  const path = '**' + auditBase + '/appointments/visit';
  await page.route(path, (r) => r.fulfill({ json: visit }));
  await page.route(path + '/reschedule', (r) => {
    const body = r.request().postDataJSON();
    writes.push(body);
    if (conflict && writes.length === 2) {
      visit = { ...original, version: 5, durationMinutes: 90, end: date + 'T13:30:00+01:00' };
      return r.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
    }
    const durationMinutes = body.durationMinutes ?? visit.durationMinutes;
    visit = {
      ...visit,
      version: visit.version + 1,
      start: body.start,
      durationMinutes,
      staff: staff.find((s) => s.id === body.staffId) ?? visit.staff,
      time: new Date(Date.parse(body.start) + 3600000).toISOString().slice(11, 16),
      end: new Date(Date.parse(body.start) + durationMinutes * 60000).toISOString(),
    };
    return r.fulfill({ json: visit });
  });
  await page.goto(preview());
  const card = page.getByTestId('calendar-visit-visit');
  await card.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  // The columns get their final width a moment after the first drawing.
  let last = '';
  await expect(async () => {
    const before = last;
    last = JSON.stringify(await card.boundingBox());
    expect(last).toBe(before);
  }).toPass({ intervals: [300] });
  const undo = page.getByRole('button', { name: /^Cofnij · Ewa/ });
  return { card, writes, undo };
}

test('holding at the edge reaches the last column and undo returns the original slot', async ({
  page,
}) => {
  const { card, writes, undo } = await open(page);
  const grid = page.getByTestId('calendar-columns');
  const box = (await card.boundingBox())!;
  const bounds = (await grid.boundingBox())!;
  const input = await page.context().newCDPSession(page);
  const y = box.y + 16;
  await input.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: box.x + 40, y }],
  });
  await expect(page.getByTestId('calendar-lifted')).toBeVisible();
  await input.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: bounds.x + bounds.width - 6, y }],
  });
  await expect(
    page.getByTestId('calendar-column-s7').getByTestId('calendar-lifted'),
  ).toBeInViewport();
  await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(undo).toBeInViewport();
  expect(writes).toEqual([expect.objectContaining({ staffId: 's7', version: 3 })]);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expectAuditTextFits(undo);
  await undo.click();
  await expect(
    page.getByTestId('calendar-column-s0').getByTestId('calendar-visit-visit'),
  ).toContainText('12:00–13:00');
  expect(writes[1]).toEqual({ start, version: 4, durationMinutes: 60, staffId: 's0' });
  await expect(undo).toHaveCount(0);
});

test('a concurrent edit wins over undo after resizing', async ({ page }) => {
  const { card, writes, undo } = await open(page, true);
  const box = (await page.getByTestId('resize-visit').boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x + 10, box.y + 23);
  await page.mouse.up();
  await expect(undo).toBeInViewport();
  await undo.click();
  await expect(page.getByText(pl.visit.conflict)).toBeVisible();
  await expect(card).toContainText('12:00–13:30');
  expect(writes).toEqual([
    { start, version: 3, durationMinutes: 75 },
    { start, version: 4, durationMinutes: 60, staffId: 's0' },
  ]);
  await expect(undo).toHaveCount(0);
});

test('the day scrolls down and back up under a held card, and cancel writes nothing', async ({
  page,
}) => {
  const { card, writes } = await open(page);
  const day = page.getByTestId('day-scroll');
  const top = () => day.evaluate((el) => el.scrollTop);
  const initial = await top();
  const box = (await card.boundingBox())!;
  const bounds = (await day.boundingBox())!;
  const input = await page.context().newCDPSession(page);
  const point = (y: number) => [{ x: box.x + 55, y }];
  await input.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: point(box.y + 16),
  });
  await expect(page.getByTestId('calendar-lifted')).toBeVisible();
  await input.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: point(bounds.y + bounds.height - 8),
  });
  await expect.poll(top).toBeGreaterThan(initial + 70);
  await input.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: point(bounds.y + 50),
  });
  await expect.poll(top).toBeLessThan(initial - 30);
  await input.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await expect(page.getByTestId('calendar-lifted')).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('the visit card can undo the time picked in the editor', async ({ page }) => {
  const { card, writes, undo } = await open(page);
  const next = date + 'T16:00:00+01:00';
  await page.route('**/availability?*', (r) =>
    r.fulfill({ json: { slots: [{ date, time: '16:00', start: next, staffIds: ['s0'] }] } }),
  );
  await card.getByRole('button', { name: /Ewa/ }).click();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button(pl.visit.move).click();
  await button('16:00').click();
  await button(pl.visit.yes).click();
  await expect(undo).toBeInViewport();
  await undo.click();
  await expect(page.getByRole('heading', { name: '12:00–13:00' })).toBeVisible();
  expect(writes).toEqual([
    { start: next, version: 3 },
    { start, version: 4, durationMinutes: 60, staffId: 's0' },
  ]);
  await expect(undo).toHaveCount(0);
});
