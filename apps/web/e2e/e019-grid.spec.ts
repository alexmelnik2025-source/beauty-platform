import { test, expect, type Page } from '@playwright/test';

test.use({ timezoneId: 'America/New_York' });
const salon = {
  id: 'loc',
  name: 'Studio',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  slotStepMinutes: 15,
};
const night = {
  date: '2027-03-28',
  time: '23:00',
  start: '2027-03-28T21:00:00Z',
  end: '2027-03-28T23:00:00Z',
};
async function open(page: Page, visit: typeof night, day = visit.date, count = 1) {
  const writes: unknown[] = [];
  const staff = Array.from({ length: count }, (_, i) => ({
    id: String(i),
    displayName: 'Anna ' + i,
    days: [{ date: day, intervals: [{ start: '00:00', end: '24:00' }] }],
  }));
  await page.route('**/v1/**', (r) => {
    const url = new URL(r.request().url());
    const from = url.searchParams.get('from')!,
      to = url.searchParams.get('to')!;
    const appointments =
      from <= visit.date && to >= visit.date
        ? [
            {
              ...visit,
              id: 'visit',
              version: 1,
              blockedUntil: visit.end,
              durationMinutes: (Date.parse(visit.end) - Date.parse(visit.start)) / 60000,
              status: 'confirmed',
              staff: staff[0],
              service: { id: 'cut', name: 'Cut' },
              customer: { name: 'Eva' },
            },
          ]
        : [];
    const key = url.pathname.split('/').pop()!;
    if (key === 'reschedule') writes.push(r.request().postDataJSON());
    const data: Record<string, unknown> = {
      refresh: { accessToken: 'test' },
      me: {
        user: { id: 'u', name: 'Owner', emailVerified: true },
        organizations: [{ id: 'org', name: 'Studio', role: 'owner' }],
      },
      permissions: { me: { role: 'owner', permissions: {}, access: 'full' } },
      locations: [salon],
      loc: salon,
      calendar: { location: salon, staff, timeOff: [], blocks: [], appointments },
      reschedule: { version: 2 },
    };
    return r.fulfill({ json: data[key] ?? [] });
  });
  await page.goto('/pl/app/calendar?date=' + day);
  await expect(page.locator('.staff-head')).toHaveCount(count);
  return writes;
}
for (const [date, start, end, duration] of [
  ['2027-03-28', '2027-03-28T00:30:00Z', '2027-03-28T01:30:00Z', 75],
  ['2027-10-31', '2027-10-30T23:30:00Z', '2027-10-31T02:30:00Z', 195],
] as const) {
  test('salon clocks and resize ' + date, async ({ page }) => {
    await page.clock.setFixedTime(new Date(end));
    const writes = await open(page, { date, time: '01:30', start, end });
    await expect(page.locator('.rail div')).toHaveCount(24);
    await expect(page.locator('.rail').getByText('02:00')).toHaveCount(1);
    await expect(page.locator('.now-line')).toHaveCSS('top', '280px');
    const visit = page.locator('button.event');
    await expect.soft(visit).toHaveCSS('height', '158px');
    await expect.soft(visit).toContainText('01:30–03:30');
    await page.getByRole('slider').press('ArrowDown');
    await expect
      .poll(() => writes)
      .toEqual([expect.objectContaining({ start, durationMinutes: duration })]);
  });
}
test('midnight clips the first segment and dragging preserves the real start', async ({ page }) => {
  const writes = await open(page, night);
  const visit = page.locator('button.event');
  await visit.hover({ position: { x: 20, y: 15 } });
  await expect.soft(visit).toHaveCSS('height', '78px');
  const box = (await visit.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + 15;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 20, { steps: 4 });
  await expect.soft(page.locator('.is-ghost')).toContainText('22:45–00:45');
  await page.mouse.up();
  await expect
    .poll(() => writes)
    .toEqual([expect.objectContaining({ start: '2027-03-28T20:45:00.000Z' })]);
});
test('resize the continuation with twelve staff and large text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const writes = await open(page, night, '2027-03-29', 12);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  const visit = page.locator('button.event');
  await expect(visit).toContainText('23:00–01:00');
  await expect(visit).toHaveCSS('top', '0px');
  await expect(visit).toHaveCSS('height', '78px');
  await page.getByRole('slider').press('ArrowDown');
  await expect
    .poll(() => writes)
    .toEqual([expect.objectContaining({ start: night.start, durationMinutes: 135 })]);
});

test('dragging the morning segment moves the start on the previous evening', async ({ page }) => {
  const writes = await open(page, night, '2027-03-29');
  const visit = page.locator('button.event');
  await visit.hover();
  const box = (await visit.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + 15;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 20, { steps: 4 });
  await expect(page.locator('.is-ghost')).toContainText('23:15–01:15');
  await page.mouse.up();
  await expect
    .poll(() => writes)
    .toEqual([expect.objectContaining({ start: '2027-03-28T21:15:00.000Z' })]);
});

test('one visit spans two week columns with one resize handle', async ({ page }) => {
  const visit = {
    date: '2027-03-29',
    time: '23:00',
    start: '2027-03-29T21:00:00Z',
    end: '2027-03-29T23:00:00Z',
  };
  await open(page, visit);
  await page.getByRole('button', { name: 'Tydzień', exact: true }).click();
  await expect(page.locator('button.event')).toHaveText(['23:00–01:00EvaCut', '23:00–01:00EvaCut']);
  await expect(page.getByRole('slider')).toHaveCount(1);
});
