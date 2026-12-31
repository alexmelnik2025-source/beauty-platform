import { expect, test, type Page } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { enlargeText } from './app-audit-client-fixture';
import { stepCalendarDay } from './calendar-day-navigation';

const preview = useAuditPreview();
const date = '2026-12-15';

async function openCalendar(page: Page, role: 'owner' | 'staff') {
  await installAuditSession(page, role, { viewAllAppointments: role !== 'staff' });
  await page.clock.setFixedTime(new Date(date + 'T09:00:00Z'));
  const team = ['Ilian', 'Alexandr', 'Ilya', 'Nazar', 'Inactive'].map((displayName, sortOrder) => ({
    id: displayName,
    displayName,
    sortOrder,
    active: sortOrder < 4,
    userId: sortOrder === 1 ? 'user' : null,
    locationId: 'loc',
  }));
  await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: [...team].reverse() }));
  await page.route('**' + auditBase + '/calendar?**', (r) => {
    const day = new URL(r.request().url()).searchParams.get('from')!;
    const staff = team.slice(0, 4).map((person) => ({
      ...person,
      days: [
        { date: day, intervals: person.sortOrder === 3 ? [] : [{ start: '08:00', end: '21:00' }] },
      ],
    }));
    const appointments = [...staff, null].map((person, i) => ({
      id: 'v' + i,
      staff: person,
      date: day,
      time: '14:00',
      start: day + 'T14:00:00+01:00',
      end: day + 'T15:00:00+01:00',
      status: 'confirmed',
      service: { name: 'Cut' },
      customer: { name: 'Klient ' + i },
    }));
    return r.fulfill({
      json: {
        from: day,
        to: day,
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
        staff: day === date ? staff : [staff[1]],
        appointments,
        blocks: [],
        timeOff: [],
      },
    });
  });
  await page.route('**' + auditBase + '/appointments/v4', (r) =>
    r.fulfill({
      json: {
        id: 'v4',
        version: 1,
        staff: null,
        date,
        time: '14:00',
        start: date + 'T14:00:00+01:00',
        end: date + 'T15:00:00+01:00',
        service: { id: 's', name: 'Cut' },
        customer: { name: 'Klient 4' },
        status: 'confirmed',
        durationMinutes: 60,
        priceGrosze: null,
        tipGrosze: 0,
      },
    }),
  );
  await page.goto(preview());
}

for (const width of [320, 390]) {
  test.describe(width + 'px', () => {
    test.use({ locale: 'pl', viewport: { width, height: 740 }, isMobile: true, hasTouch: true });
    test('owner sees all columns, pinned names and unassigned visits at 130%', async ({ page }) => {
      await openCalendar(page, 'owner');
      const grid = page.getByTestId('calendar-columns');
      const columns = grid.getByTestId(/^calendar-column-/);
      const filter = page.getByTestId('calendar-filter').getByRole('button', { pressed: true });
      const names = ['Ilian', 'Alexandr', 'Ilya', 'Nazar'];
      await expect(filter).toHaveAccessibleName(/Wszyscy/);
      const card = grid.getByTestId('calendar-visit-v1');
      await expect(card).toHaveCSS('height', '72px');
      if (width === 390) {
        await expect(columns.last().getByRole('button').first()).toBeInViewport({ ratio: 1 });
        await expectAuditTextFits(card.getByText('14:00–15:00'));
      }
      await enlargeText(grid.getByText('Ilian', { exact: true }), width);
      await expect(columns).toHaveCount(4);
      for (const [i, name] of names.entries()) {
        await expect(columns.nth(i).getByText(name, { exact: true })).toBeVisible();
        await expect(columns.nth(i).getByTestId('calendar-visit-v' + i)).toContainText(
          'Klient ' + i,
        );
      }
      const unassigned = page.getByRole('heading', { name: 'Bez specjalisty' });
      await expect(unassigned).toBeVisible();
      await expect(page.getByText('Klient 4', { exact: true })).toHaveCount(1);
      const scroll = page.getByTestId('day-scroll');
      await scroll.evaluate((el) => {
        el.scrollTop = 350;
      });
      await grid.evaluate((el) => {
        el.scrollLeft = el.scrollWidth;
      });
      const last = columns.last().getByRole('button', { name: 'Nazar · Nie pracuje' });
      await expect(last).toBeInViewport({ ratio: 1 });
      await expect
        .poll(async () => Math.abs((await last.boundingBox())!.y - (await scroll.boundingBox())!.y))
        .toBeLessThan(2);
      await expectAuditTextFits(last);
      await expect(columns.last().getByTestId('calendar-visit-v3')).toBeInViewport();
      if (width === 320) {
        await expect(columns.first()).not.toBeInViewport();
        expect(await grid.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      } else {
        expect(await grid.evaluate((el) => el.scrollWidth)).toBe(
          await grid.evaluate((el) => el.clientWidth),
        );
        await expect(columns.first()).toBeInViewport();
      }
      await page.getByTestId('calendar-filter').getByRole('button', { name: 'Alexandr' }).click();
      await expect(columns).toHaveCount(1);
      await expect(columns).toContainText('Klient 1');
      await expect(card).toHaveCSS('height', '72px');
      expect((await columns.boundingBox())!.width).toBeCloseTo((await grid.boundingBox())!.width);
      await expect(unassigned).toHaveCount(0);
      await stepCalendarDay(page, 1);
      await expect(columns).toHaveCount(1);
      await expect(filter).toHaveAccessibleName(/Alexandr/);
      await page.getByTestId('calendar-filter').getByRole('button', { name: 'Wszyscy' }).click();
      await expect(columns).toHaveCount(4);
      await expect(columns.last()).toContainText('Klient 3');
      await page.getByTestId('calendar-filter').getByRole('button', { name: 'Ilya' }).click();
      await expect(columns).toHaveCount(1);
      await page.reload();
      await expect(filter).toHaveAccessibleName(/Wszyscy/);
      await expect(columns).toHaveCount(4);
      await page.getByText('Klient 4', { exact: true }).click();
      await expect(page.getByText(/· Bez specjalisty$/)).toBeVisible();
      await expect(grid).toHaveCount(0);
    });
  });
}

test('staff without the right to see all sees only their own appointments in the grid and list', async ({
  page,
}) => {
  await openCalendar(page, 'staff');
  await expect(page.getByTestId(/^calendar-column-/)).toHaveCount(1);
  await expect(page.getByTestId('calendar-visit-v1')).toHaveCSS('height', '72px');
  await expect(page.getByTestId('calendar-column-Alexandr')).toContainText('Klient 1');
  await expect(page.getByText(/^Klient [0234]$/)).toHaveCount(0);
  await expect(page.getByTestId('calendar-filter')).toHaveCount(0);
  await expect(page.getByTestId('calendar-summary')).toContainText('1 wizyta');
  await page.getByTestId('calendar-summary-action').click();
  // The summary has no list of visits; nobody else's may appear there either.
  await expect(page.getByTestId('day-summary-screen')).toBeVisible();
  await expect(page.getByText(/^Klient [0234]$/)).toHaveCount(0);
  await page.getByTestId('day-summary-back').click();
  await page.getByTestId('calendar-visit-v1').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('calendar-visit-v1')).toBeInViewport();
});

test('five specialists leave part of the next column visible on a 402px screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 402, height: 800 });
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date(date + 'T09:00:00Z'));
  const staff = Array.from({ length: 5 }, (_, i) => ({
    id: 's' + i,
    displayName: 'Anna ' + i,
    active: true,
    sortOrder: i,
    days: [{ date, intervals: [{ start: '09:00', end: '10:00' }] }],
  }));
  await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: staff }));
  await page.route('**' + auditBase + '/calendar?**', (r) =>
    r.fulfill({
      json: {
        from: date,
        to: date,
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 5 },
        staff,
        appointments: [],
        blocks: [],
        timeOff: [],
      },
    }),
  );
  await page.goto(preview());
  const grid = page.getByTestId('calendar-columns');
  const columns = grid.getByTestId(/^calendar-column-/);
  await expect(columns).toHaveCount(5);
  await expect(columns.nth(3)).toBeInViewport();
  await expect(columns.nth(3)).not.toBeInViewport({ ratio: 1 });
  await expect(columns.last()).not.toBeInViewport();
  await columns.last().scrollIntoViewIfNeeded();
  await expect(columns.last()).toBeInViewport({ ratio: 1 });
  await expect(columns.last().getByTestId('free-09:00')).toHaveCSS('height', '72px');
  await page
    .getByTestId('calendar-filter')
    .getByRole('button', { name: /Anna 4/ })
    .click();
  await expect(columns).toHaveCount(1);
  await expect(columns.getByTestId('free-09:00')).toHaveCSS('height', '72px');
});
