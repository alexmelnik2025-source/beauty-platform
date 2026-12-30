import { expect, test, type Page } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { gridEditCancelled } from '../../mobile-business/src/calendarGridWords';
import { DICTIONARIES } from '../../mobile-business/src/i18n';

const preview = useAuditPreview();
const date = '2026-12-15';
const t = DICTIONARIES.ru;
const names = ['Илья', 'Александр', 'Анна', 'Назар'];
const people = names.map((displayName, i) => ({
  id: 's' + i,
  displayName,
  sortOrder: i,
  active: true,
  // The signed-in specialist is the third in the salon's order.
  userId: i === 2 ? 'user' : null,
  locationId: 'loc',
  serviceIds: [],
}));
const clients = ['Мария К.', 'Олег', 'Ева', 'Павел'];
const instant = (day: string, time: string) => `${day}T${time}:00+01:00`;

type Rights = NonNullable<Parameters<typeof installAuditSession>[2]>;

/** The answers of the server: own column first; without the right only the own one. */
async function open(page: Page, rights: Rights = {}) {
  await installAuditSession(page, 'staff', rights);
  await page.addInitScript(() => localStorage.setItem('beauty.business.locale', 'ru'));
  await page.clock.setFixedTime(new Date(date + 'T09:00:00Z'));
  const all = rights.viewAllAppointments !== false;
  const everything = !!rights.manageAllAppointments;
  const shown = all ? [people[2]!, people[0]!, people[1]!, people[3]!] : [people[2]!];
  const writes: string[] = [];
  const reads: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (!path.startsWith(auditBase)) return;
    if (request.method() === 'GET') reads.push(path.slice(auditBase.length));
    else writes.push(request.method() + ' ' + path.slice(auditBase.length));
  });
  await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: people }));
  const visit = (day: string, i: number) => {
    const own = i === 2;
    const time = ['12:00', '13:00', '12:30', '15:00'][i]!;
    const end = ['13:00', '14:00', '13:30', '16:00'][i]!;
    return {
      id: 'v' + i,
      staff: { id: 's' + i, displayName: names[i] },
      date: day,
      time,
      start: instant(day, time),
      end: instant(day, end),
      status: 'confirmed',
      version: 1,
      service: { id: 'cut', name: 'Стрижка' },
      customer: { id: 'c' + i, name: clients[i], phone: null, email: null },
      priceGrosze: own || everything ? 12300 : null,
      paidAt: null,
      durationMinutes: 60,
      tipGrosze: 0,
      history: [],
      coupons: [],
      reservedProducts: [],
    };
  };
  await page.route('**' + auditBase + '/calendar?**', (r) => {
    const query = new URL(r.request().url()).searchParams;
    const from = query.get('from')!;
    const to = query.get('to')!;
    const days = [from];
    while (days.at(-1)! < to) {
      const next = new Date(days.at(-1)! + 'T12:00:00Z');
      next.setUTCDate(next.getUTCDate() + 1);
      days.push(next.toISOString().slice(0, 10));
    }
    return r.fulfill({
      json: {
        from,
        to,
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15, currency: 'PLN' },
        staff: shown.map((person) => ({
          ...person,
          days: days.map((day) => ({
            date: day,
            intervals: person.id === 's3' ? [] : [{ start: '11:00', end: '19:00' }],
          })),
        })),
        appointments: days
          .filter((day) => day === date)
          .flatMap((day) => shown.map((person) => visit(day, Number(person.id.slice(1))))),
        blocks: all
          ? [
              {
                id: 'b1',
                staffId: 's1',
                date,
                start: instant(date, '15:00'),
                end: instant(date, '16:00'),
                reason: null,
                version: 1,
              },
            ]
          : [],
        timeOff: all
          ? [
              {
                id: 'o1',
                staffId: 's0',
                start: instant(date, '16:00'),
                end: instant(date, '19:00'),
                note: null,
              },
            ]
          : [],
      },
    });
  });
  for (const i of [0, 1, 2, 3])
    await page.route(`**${auditBase}/appointments/v${i}`, (r) =>
      r.request().method() === 'GET' ? r.fulfill({ json: visit(date, i) }) : r.fallback(),
    );
  await page.goto(preview());
  return { writes, reads };
}

const columns = (page: Page) =>
  page.getByTestId('calendar-columns').getByTestId(/^calendar-column-/);
const columnIds = (page: Page) =>
  columns(page).evaluateAll((list) => list.map((c) => c.getAttribute('data-testid')));

async function touchDrag(page: Page, x: number, y: number, dx: number, dy: number) {
  const input = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', px = 0, py = 0) =>
    input.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x: px, y: py }],
    });
  await send('touchStart', x, y);
  await page.waitForTimeout(900);
  for (let step = 1; step <= 5; step++)
    await send('touchMove', x + (dx * step) / 5, y + (dy * step) / 5);
  await send('touchEnd');
  await input.detach();
}

async function choose(page: Page, name: string) {
  await page.getByTestId('calendar-scope').click();
  await page.getByTestId('calendar-scope-sheet').getByRole('radio', { name }).click();
}

test.use({
  locale: 'ru',
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});

test('a specialist sees everyone, own column first, without money', async ({ page }) => {
  await open(page);
  await expect(columns(page)).toHaveCount(4);
  expect(await columnIds(page)).toEqual([2, 0, 1, 3].map((i) => 'calendar-column-s' + i));
  for (const name of clients)
    await expect(page.getByTestId('calendar-columns')).toContainText(name);
  // Colleagues' schedules: an absence and a block without the reason.
  await expect(page.getByTestId('calendar-column-s0')).toContainText(t.touch.absence);
  await expect(page.getByTestId('calendar-column-s1')).toContainText('Заблокировано');
  await expect(page.getByTestId('calendar-columns')).not.toContainText(/zł|PLN|123/);
  // The day's count is about the own visits only.
  await expect(page.getByTestId('calendar-summary')).toContainText('1 визит');
  await page.screenshot({ path: test.info().outputPath('seeall-1.png') });

  await page.getByTestId('calendar-scope').click();
  await expect(page.getByTestId('calendar-scope-sheet')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('seeall-2.png'), animations: 'disabled' });
});

test("a colleague's visit opens to look at and cannot be moved; holding there does nothing", async ({
  page,
}) => {
  const { writes, reads } = await open(page);
  const other = page.getByTestId('calendar-visit-v0');
  await expect(other).toBeVisible();
  const box = (await other.boundingBox())!;
  await touchDrag(page, box.x + 20, box.y + 20, 0, 90);
  const after = (await other.boundingBox())!;
  expect(after.height).toBe(box.height);
  // An empty hour of the colleague offers neither a visit nor a block.
  const column = (await page.getByTestId('calendar-column-s0').boundingBox())!;
  const now = (await other.boundingBox())!;
  await touchDrag(page, column.x + 20, now.y + now.height + 30, 0, 20);
  await expect(page.getByRole('button', { name: t.blocks.add, exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: t.touch.visit, exact: true })).toHaveCount(0);
  expect(writes).toEqual([]);

  reads.length = 0;
  await other.click();
  await expect(page.getByText(clients[0]!, { exact: true })).toBeVisible();
  await expect(page.getByText('Стрижка').last()).toBeVisible();
  await expect(page.getByText(/zł|PLN/)).toHaveCount(0);
  for (const name of [
    t.visit.markCame,
    t.visit.markNoShow,
    t.visit.move,
    t.visit.cancel,
    t.visit.bookAgain,
  ])
    await expect(page.getByRole('button', { name })).toHaveCount(0);
  // Nothing the server would refuse is asked for.
  expect(reads.filter((path) => path.startsWith('/appointments/'))).toEqual(['/appointments/v0']);
});

test('the own visit cannot be handed to a colleague and has its actions', async ({ page }) => {
  const { writes } = await open(page);
  const own = page.getByTestId('calendar-visit-v2');
  await own.click();
  await expect(page.getByRole('button', { name: t.visit.move })).toBeVisible();
  await page.reload();
  const box = (await own.boundingBox())!;
  const next = (await page.getByTestId('calendar-column-s3').boundingBox())!;
  await touchDrag(page, box.x + 20, box.y + 20, next.x - box.x, 0);
  await expect(page.getByRole('alert')).toHaveText(gridEditCancelled(t));
  await expect(page.getByTestId('calendar-column-s2')).toContainText(clients[2]!);
  await expect(page.getByTestId('calendar-column-s3')).not.toContainText(clients[2]!);
  expect(writes).toEqual([]);
});

test('the choice "my calendar" works in the day and the week and is kept for this person only', async ({
  page,
}) => {
  await open(page);
  await expect(columns(page)).toHaveCount(4);
  await expect(page.getByTestId('calendar-scope')).toContainText(t.navigation.allStaff);
  await choose(page, t.navigation.myCalendar);
  await expect(page.getByTestId('calendar-scope')).toContainText(t.navigation.myCalendar);
  expect(await columnIds(page)).toEqual(['calendar-column-s2']);
  await expect(page.getByText(clients[0]!)).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId('calendar-scope')).toContainText(t.navigation.myCalendar);
  await expect(columns(page)).toHaveCount(1);
  const saved = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.includes('ownCalendar')),
  );
  expect(saved).toEqual(['beauty.business.ownCalendar.user.loc']);

  await page.getByRole('button', { name: t.week.open, exact: true }).click();
  await expect(page.getByTestId('calendar-scope')).toContainText(t.navigation.myCalendar);
  await expect(
    page.getByRole('button', { name: /15 декабря.*визиты: 1 .*работают: 1/ }),
  ).toBeVisible();
  await choose(page, t.navigation.allStaff);
  await expect(
    page.getByRole('button', { name: /15 декабря.*визиты: 4 .*работают: 3/ }),
  ).toBeVisible();
  await page.reload();
  await expect(columns(page)).toHaveCount(4);
});

test('losing the right falls back to the own column without an error', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('beauty.business.ownCalendar.someone.loc', '1'),
  );
  await open(page, { viewAllAppointments: false });
  await expect(columns(page)).toHaveCount(1);
  expect(await columnIds(page)).toEqual(['calendar-column-s2']);
  await expect(page.getByTestId('calendar-scope')).toHaveCount(0);
  await expect(page.getByTestId('calendar-filter')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test("another person's choice on the same phone is not inherited", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('beauty.business.ownCalendar.someone.loc', '1'),
  );
  await open(page);
  await expect(columns(page)).toHaveCount(4);
});

test('reception sees and works with everyone', async ({ page }) => {
  await open(page, { manageAllAppointments: true, frontDesk: true });
  await expect(columns(page)).toHaveCount(4);
  await expect(page.getByTestId('calendar-filter')).toBeVisible();
  await expect(page.getByTestId('calendar-scope')).toHaveCount(0);
  await expect(page.getByTestId('calendar-summary')).toContainText('4 визита');
  await page.getByTestId('calendar-visit-v0').click();
  await expect(page.getByRole('button', { name: t.visit.move })).toBeVisible();
});
