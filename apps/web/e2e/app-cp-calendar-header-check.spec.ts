import { expect, test, type Page } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { enlargeText } from './app-audit-client-fixture';
import { pl } from '../../mobile-business/src/locales/pl';
import { en } from '../../mobile-business/src/locales/en';
import { ru } from '../../mobile-business/src/locales/ru';
import { uk } from '../../mobile-business/src/locales/uk';
import { forSpecialist, personOf, salonDay, serveDayReport, visitRow } from './day-report-fixture';
import { chosenTime } from './new-visit';
import { openWeek } from './calendar-panel';

const preview = useAuditPreview();
const date = '2026-12-15';
const tomorrow = '2026-12-16';
const longName = 'Aleksandra Katarzyna Kowalska Nowak Wysocka';
const words = {
  pl: ['Otwórz · Podsumowanie dnia', 'Kalendarz', '2 wizyty', '1 wizyta', '0 wizyt'],
  en: ['Open · Day summary', 'Calendar', '2 visits', '1 visit', '0 visits'],
  uk: ['Відкрити · Підсумок дня', 'Календар', '2 візити', '1 візит', '0 візитів'],
  ru: ['Открыть · Итог дня', 'Календарь', '2 визита', '1 визит', '0 визитов'],
} as const;

async function session(page: Page, role: 'staff' | 'owner', count: number) {
  await installAuditSession(page, role, { viewOwnEarnings: true });
  await page.clock.setFixedTime(new Date(date + 'T07:00:00Z'));
  const team = Array.from({ length: count }, (_, i) => ({
    id: 's' + i,
    displayName: i === 9 ? longName : 'Anna ' + i,
    sortOrder: i,
    userId: i === 0 ? 'user' : null,
    active: true,
    locationId: 'loc',
    serviceIds: ['cut'],
  }));
  await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: team }));
  await page.route('**' + auditBase + '/calendar?**', (r) => {
    const day = new URL(r.request().url()).searchParams.get('from')!;
    if (day === '2026-12-17') return r.fulfill({ status: 500, json: {} });
    const staff = team.map((person) => ({
      ...person,
      days: [{ date: day, intervals: [{ start: '09:00', end: '16:00' }] }],
    }));
    const appointments =
      day === date
        ? [10, 12].map((h, i) => ({
            id: 'v' + i,
            staff: staff[i % count],
            version: 3,
            date,
            time: h + ':00',
            start: date + 'T' + h + ':00:00+01:00',
            end: date + 'T' + (h + 1) + ':00:00+01:00',
            service: { id: 'cut', name: 'Cut' },
            customer: { id: 'c' + i, name: 'Client ' + i },
            status: 'confirmed',
            priceGrosze: 9000,
          }))
        : [];
    return r.fulfill({
      json: {
        from: day,
        to: day,
        staff,
        appointments,
        blocks: [],
        timeOff: [],
        location: { timezone: 'Europe/Warsaw', currency: 'PLN', slotStepMinutes: 15 },
      },
    });
  });
  // Two finished visits, one of them the signed-in specialist's.
  const people = ['s0', 's1'].map((id, i) =>
    personOf(
      id,
      'Anna ' + i,
      [visitRow('v' + i, 10 + 2 * i + ':00', 'Client ' + i, 'Cut', 135000, 'card')],
      undefined,
    ),
  );
  const report = salonDay(date, people, []);
  await serveDayReport(page, role === 'staff' ? forSpecialist(report, 's0') : report);
  const tillReads: string[] = [];
  await page.route('**' + auditBase + '/reports?**', (r) =>
    r.fulfill({
      json: {
        from: date,
        to: date,
        scope: 'location',
        location: { currency: 'PLN' },
        payments: [],
        tips: { totalGrosze: 0 },
        totals: { paid: 1, completed: 1, revenueGrosze: 99900 },
      },
    }),
  );
  await page.route('**' + auditBase + '/reports/till-close?**', (r) => {
    tillReads.push(r.request().url());
    return r.fulfill({ status: 503, json: {} });
  });
  return tillReads;
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(locale + ' ' + width + 'px', () => {
      test.use({ locale, viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
      for (const role of ['owner', 'staff'] as const) {
        test(role + ' summary, access and selected specialist at 130%', async ({ page }) => {
          const reads = await session(page, role, 10);
          const report = page.waitForResponse('**' + auditBase + '/reports?**');
          await page.goto(preview());
          await report;
          const t = { pl, en, uk, ru }[locale];
          const [open, back, two, one, empty] = words[locale];
          const header = page.getByTestId('calendar-header');
          const action = header.getByTestId('calendar-summary-action');
          const summary = header.getByTestId('calendar-summary');
          const filter = page.getByTestId('calendar-filter');
          await enlargeText(header.getByTestId('calendar-date').getByText(/⌄/), width);
          await expect(action).toHaveAccessibleName(new RegExp('^' + open + ' · '));
          await expect(header.getByTestId('calendar-date')).toHaveAccessibleName(
            new RegExp('^' + t.day.today + ' · '),
          );
          await expect(summary).toContainText(role === 'owner' ? two : one);
          if (role === 'owner') {
            await expect(summary).toContainText('999');
            await expect(filter.getByRole('button')).toHaveCount(11);
            const last = filter.getByRole('button', { name: longName });
            await last.click();
            await expect(last).toBeInViewport({ ratio: 1 });
            await expectAuditTextFits(last);
            await expect(page.getByTestId('calendar-column-s9')).toBeVisible();
          } else {
            await expect(filter).toHaveCount(0);
            // A colleague's visit is in the calendar, but not in the person's own day.
            await expect(page.getByTestId('calendar-scope')).toBeVisible();
            await expect(page.getByTestId('calendar-visit-v1')).toBeVisible();
            await expect(summary).not.toContainText('999');
          }
          await expectAuditTextFits(header);
          await expect(page.getByTestId('day-summary-screen')).toHaveCount(0);
          await expect(page.getByTestId('clients-now')).toHaveCount(0);
          await expect(page.getByTestId('till')).toHaveCount(0);
          const scroll = page.getByTestId('day-scroll');
          const position = await scroll.evaluate((el) => el.scrollTop);
          await action.click();
          const screen = page.getByTestId('day-summary-screen');
          await expect(
            screen.getByRole('heading', { name: open.split(' · ')[1]! + ', ' }),
          ).toBeVisible();
          await expect(screen.getByTestId('day-money')).toContainText(/2700|1350/);
          await expect(page.getByTestId('day-summary-back')).toHaveAccessibleName(back);
          await expect(page.getByTestId('calendar-columns')).toBeHidden();
          await expect(page.getByRole('tablist')).toHaveCount(0);
          await expectAuditTextFits(screen);
          if (role === 'staff') {
            await expect(screen.getByText('Client 0', { exact: true })).toBeVisible();
            await expect(screen.getByText('Client 1', { exact: true })).toHaveCount(0);
            await expect(screen).not.toContainText('2700');
            await expect(page.getByTestId('till')).toHaveCount(0);
            expect(reads).toEqual([]);
          }
          await page.getByTestId('day-summary-back').click();
          await expect(screen).toHaveCount(0);
          await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(position);
          await openWeek(page);
          await page.getByTestId('day-' + tomorrow).click();
          await expect(summary).toContainText(empty);
          await expect(summary).not.toContainText('999');
          await expect(page.getByText(t.day.empty, { exact: true })).toBeVisible();
          await expectAuditTextFits(header);
          await page.getByTestId('day-2026-12-17').click();
          await expect(page.getByRole('alert').filter({ hasText: t.error.generic })).toBeVisible();
          await expect(summary).not.toContainText(empty);
          await page.getByTestId('day-' + tomorrow).click();
          await expect(summary).toContainText(empty);
          await expect(page.getByRole('alert').filter({ hasText: t.error.generic })).toHaveCount(0);
          await expect(action).toBeVisible();
          await expect(screen).toHaveCount(0);
          await expect(page.getByTestId(/^calendar-column-/)).toHaveCount(
            role === 'owner' ? 1 : 10,
          );
          if (role === 'owner')
            await expect(filter.getByRole('button', { pressed: true })).toHaveAccessibleName(
              new RegExp(longName),
            );
        });
      }
    });
  }
}

test.describe('touch', () => {
  test.use({ locale: 'pl', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  async function hold(page: Page, moveHours?: number) {
    const moving = moveHours !== undefined;
    const target = page.getByTestId(moving ? 'calendar-visit-v0' : 'free-09:00');
    await target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const box = (await target.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const input = await page.context().newCDPSession(page);
    await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    if (moving) {
      await expect(page.getByTestId('calendar-lifted')).toContainText('Client 0');
      await input.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y + box.height * moveHours }],
      });
    } else {
      await expect(page.getByText('09:30–10:30', { exact: true })).toBeVisible();
    }
    await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await input.detach();
  }

  test('one hold opens one visit for the selected specialist and time', async ({ page }) => {
    await session(page, 'owner', 2);
    await page.route('**' + auditBase + '/services', (r) =>
      r.fulfill({
        json: [
          {
            id: 'cut',
            name: 'Cut',
            durationMinutes: 60,
            priceGrosze: 9000,
            active: true,
            staffIds: ['s0', 's1'],
          },
        ],
      }),
    );
    const requests: URLSearchParams[] = [];
    await page.route('**' + auditBase + '/availability?**', (r) => {
      requests.push(new URL(r.request().url()).searchParams);
      return r.fulfill({
        json: {
          durationMinutes: 60,
          slots: ['09:30', '10:00'].map((time) => ({
            date,
            time,
            start: date + 'T' + time + ':00+01:00',
            staffIds: ['s1'],
          })),
        },
      });
    });
    await page.goto(preview());
    await page.getByTestId('calendar-filter').getByRole('button', { name: 'Anna 1' }).click();
    await expect(page.getByTestId(/^calendar-column-/)).toHaveCount(1);
    await hold(page);
    const add = page.getByRole('button', { name: pl.touch.visit, exact: true });
    await expect(add).toHaveCount(1);
    await add.tap();
    await expect(chosenTime(page, pl.newVisit, '09:30')).toBeVisible();
    await expect(page.getByText('✓ Anna 1', { exact: true })).toBeVisible();
    expect(requests.map((q) => [q.get('staffId'), q.get('from')])).toEqual([['s1', date]]);
  });

  test('busy slot, disconnected write and rejected move preserve the original visit', async ({
    page,
  }) => {
    await session(page, 'owner', 1);
    const writes: unknown[] = [];
    await page.route('**' + auditBase + '/appointments/v0/reschedule', (r) => {
      writes.push(r.request().postDataJSON());
      if (writes.length === 1) return r.abort('internetdisconnected');
      return r.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN' } } });
    });
    await page.goto(preview());
    await expect(page.getByTestId('calendar-filter').getByRole('button')).toHaveCount(2);
    const column = page.getByTestId('calendar-column-s0');
    const visit = column.getByTestId('calendar-visit-v0');
    await expect(visit).toContainText('10:00–11:00');
    const top = await visit.evaluate((el) => (el as HTMLElement).offsetTop);
    for (const [i, message] of [
      pl.touch.overlap,
      pl.error.network,
      pl.newVisit.problem.taken,
    ].entries()) {
      const refresh = i ? page.waitForResponse('**' + auditBase + '/calendar?**') : null;
      await hold(page, i ? 1 : 2);
      await refresh;
      await expect(column.getByRole('alert')).toHaveText(message);
      await expect(page.getByTestId('calendar-lifted')).toHaveCount(0);
      await expect(column.getByText('11:00–12:00', { exact: true })).toHaveCount(0);
      await expect(visit).toContainText('10:00–11:00');
      expect(await visit.evaluate((el) => (el as HTMLElement).offsetTop)).toBe(top);
      expect(writes).toHaveLength(i);
      await column.getByRole('button', { name: pl.visit.close, exact: true }).click();
    }
    for (const write of writes)
      expect(write).toEqual({ version: 3, start: date + 'T11:00:00+01:00' });
  });

  test('a pending move is submitted once and cannot replace a newly selected day', async ({
    page,
  }) => {
    await session(page, 'owner', 1);
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const path = '**' + auditBase + '/appointments/v0/reschedule';
    let writes = 0;
    await page.route(path, async (route) => {
      writes++;
      await pending;
      await route.fulfill({ json: {} });
    });
    await page.goto(preview());
    await hold(page, 1);
    await expect.poll(() => writes).toBe(1);
    const visit = page.getByTestId('calendar-visit-v0');
    const box = (await visit.boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + 20, box.y + 20 + box.height);
    await page.mouse.up();
    await openWeek(page);
    await page.getByTestId('day-' + tomorrow).click();
    const summary = page.getByTestId('calendar-summary');
    await expect(summary).toContainText('0 wizyt');
    const response = page.waitForResponse(path);
    release();
    await (await response).finished();
    await page.getByTestId('calendar-summary-action').click();
    await expect(page.getByTestId('day-summary-screen')).toContainText('16 grudnia');
    await page.getByTestId('day-summary-back').click();
    await expect(page.getByText(pl.day.empty, { exact: true })).toBeVisible();
    await expect(summary).toContainText('0 wizyt');
    expect(writes).toBe(1);
  });
});

test.describe('calendar position after day summary details', () => {
  test.use({ viewport: { width: 390, height: 640 }, isMobile: true, locale: 'pl-PL' });
  for (const detail of ['visit', 'settlement']) {
    test('returns from ' + detail + ' to the scrolled calendar', async ({ page }) => {
      await session(page, 'owner', 1);
      await page.route('**' + auditBase + '/reports/settlement?*', (r) =>
        r.fulfill({
          json: {
            date,
            scope: 'location',
            controlled: true,
            servicesGrosze: 0,
            productsGrosze: 0,
            staff: [],
          },
        }),
      );
      await page.route('**' + auditBase + '/appointments/v0', (r) =>
        r.fulfill({
          json: {
            id: 'v0',
            date,
            time: '10:00',
            start: date + 'T09:00:00Z',
            end: date + 'T10:00:00Z',
            staff: { id: 's0', displayName: 'Anna 0' },
            service: { id: 'cut', name: 'Cut' },
            customer: { id: 'c0', name: 'Client 0' },
            status: 'confirmed',
            priceGrosze: 9000,
            version: 3,
            durationMinutes: 60,
          },
        }),
      );
      await page.goto(preview());
      await expect(page.getByTestId('calendar-visit-v0')).toBeVisible();
      const scroll = page.getByTestId('day-scroll');
      const position = await scroll.evaluate((el) => {
        el.scrollTop = 30;
        return el.scrollTop;
      });
      expect(position).toBeGreaterThan(0);
      await page.getByTestId('calendar-summary-action').click();
      if (detail === 'visit') {
        await page.getByTestId('day-top').click();
        await page.getByTestId('day-staff-s0').click();
        await page
          .getByTestId('day-person-screen')
          .getByRole('button', { name: /Client 0/ })
          .click();
      } else await page.getByRole('button', { name: pl.day.tillClose, exact: true }).click();
      await page
        .getByRole('button', { name: pl.visit.back, exact: true })
        .filter({ visible: true })
        .click();
      if (detail === 'visit') {
        await page.getByTestId('day-person-back').click();
        await page.getByTestId('day-team-back').click();
      }
      await page.getByTestId('day-summary-back').click();
      await expect(scroll).toBeVisible();
      await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(position);
    });
  }
});
