import { stepCalendarDay } from './calendar-day-navigation';
import { expect, test, type Page, type Locator } from '@playwright/test';
import { addDays } from '../../mobile-business/src/day';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';
import { openWeek } from './calendar-panel';

const monday = '2026-12-07';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
function schedule(from: string, week: boolean) {
  const dates = Array.from({ length: week ? 7 : 1 }, (_, i) => addDays(from, i));
  const staff = Array.from({ length: week ? 1 : 8 }, (_, i) => ({
    id: 's' + i,
    displayName: 'Mistrz ' + i,
    days: dates.map((date) => ({ date, intervals: [{ start: '08:00', end: '20:00' }] })),
  }));
  const appointments = Array.from({ length: week ? 60 : 80 }, (_, i) => {
    const date = dates[week ? Math.floor(i / 10) : 0]!;
    const hour = String(8 + (i % 10)).padStart(2, '0');
    const end = date + 'T' + hour + ':30:00+01:00';
    return {
      id: date + '-' + i,
      date,
      time: hour + ':00',
      start: date + 'T' + hour + ':00:00+01:00',
      end,
      blockedUntil: end,
      staff: staff[week ? 0 : Math.floor(i / 10)]!,
      service: { id: 'cut', name: 'Strzyżenie' },
      customer: { id: 'c' + i, name: 'Klient KN ' + date + '/' + i },
      status: 'confirmed',
      version: 1,
    };
  });
  const blocks = Array.from({ length: week ? 0 : 15 }, (_, i) => {
    const hour = 18 + Math.floor(i / 8);
    return {
      id: 'b' + i,
      date: from,
      start: from + 'T' + hour + ':00:00+01:00',
      end: from + 'T' + hour + ':30:00+01:00',
      staffId: staff[i % 8]!.id,
      reason: 'Blok KN ' + i,
      version: 1,
    };
  });
  return {
    from,
    to: dates[dates.length - 1],
    location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
    staff,
    appointments,
    blocks,
    timeOff: [],
  };
}

declare global {
  interface Window {
    knRows: number;
    knVisitModels: number;
    knWeekDates: string[];
  }
}
async function trackCards(page: Page) {
  await page.addInitScript(() => {
    // DayScreen maps DayVisit records to Pressable cards. Count those render callbacks,
    // including work that React reconciles without changing an existing DOM node.
    window.knRows = 0;
    window.knVisitModels = 0;
    const map = Array.prototype.map;
    Array.prototype.map = function (this: unknown[], callback, receiver) {
      const first = this[0] as { customer?: string; service?: unknown } | undefined;
      // visitsOfDay projects raw appointments into display rows before rendering cards.
      const raw = this[0] as
        { customer?: { name?: string }; service?: { name?: string } } | undefined;
      if (raw?.customer?.name?.startsWith('Klient KN ') && raw.service?.name === 'Strzyżenie') {
        window.knVisitModels++;
      }
      if (first?.customer?.startsWith?.('Klient KN ') && typeof first.service === 'string') {
        return map.call(this, (value, i, rows) => {
          window.knRows++;
          return callback.call(receiver, value, i, rows);
        });
      }
      return map.call(this, callback, receiver);
    } as typeof map;
  });
}
function calendarTimer(page: Page) {
  const received = new Map<string, number>();
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.pathname === auditBase + '/calendar')
      received.set(url.searchParams.toString(), performance.now());
  });
  return async (target: Locator, from: string, to: string) => {
    await expect(target).toBeVisible();
    const start = received.get(new URLSearchParams({ from, to }).toString());
    if (start === undefined) throw new Error('Missing calendar response');
    const elapsed = Math.round(performance.now() - start);
    test.info().annotations.push({
      type: 'response-to-visible-ms',
      description: from + ' / ' + to + ' = ' + elapsed,
    });
    expect(elapsed).toBeLessThan(3000);
  };
}

for (const width of [320, 1280]) {
  test.describe('PL ' + width, () => {
    test.use({ locale: 'pl-PL', viewport: { width, height: 800 } });
    test('large day and week keep scrolling and selection local', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.clock.setFixedTime(new Date(monday + 'T06:00:00Z'));
      await trackCards(page);
      const checkTime = calendarTimer(page);
      const reads: string[] = [];
      const blockReads: string[] = [];
      const details: string[] = [];
      await page.route('**' + auditBase + '/calendar?**', (route) => {
        const params = new URL(route.request().url()).searchParams;
        const from = params.get('from')!;
        const to = params.get('to')!;
        reads.push(from + '/' + to);
        return route.fulfill({ json: schedule(from, from !== to) });
      });
      await page.route('**' + auditBase + '/time-blocks?**', (route) => {
        const from = new URL(route.request().url()).searchParams.get('from')!;
        blockReads.push(from);
        return route.fulfill({ json: schedule(from, false).blocks });
      });
      const next = addDays(monday, 1);
      const selected = schedule(next, false).appointments[79]!;
      await page.route('**' + auditBase + '/appointments/' + selected.id, (route) => {
        details.push(selected.id);
        return route.fulfill({
          json: {
            ...selected,
            durationMinutes: 30,
            source: 'manual',
            priceGrosze: null,
            tipGrosze: 0,
          },
        });
      });
      const app = await serveApp('mobile-business');
      try {
        await page.goto(app.url);
        const cards = page.getByRole('button', { name: /Klient KN .* · Strzyżenie( · .+)?$/ });
        await checkTime(
          page.getByText('Klient KN ' + monday + '/0', { exact: true }),
          monday,
          monday,
        );
        await expect(cards).toHaveCount(80);
        await expect(page.getByLabel(/^Zablokowany czas · Blok KN \d+ /)).toHaveCount(15);
        await stepCalendarDay(page, 1);
        const first = page.getByText('Klient KN ' + next + '/0', { exact: true });
        await checkTime(first, next, next);
        await expect(cards).toHaveCount(80);
        expect(await page.evaluate(() => window.knRows)).toBeGreaterThanOrEqual(160);
        const last = page.getByRole('button', { name: new RegExp(selected.customer.name + ' ·') });
        await first.scrollIntoViewIfNeeded();
        await last.scrollIntoViewIfNeeded();
        await expect(last).toBeInViewport();
        const builds = await page.evaluate(() => window.knVisitModels);
        expect(builds).toBe(2);
        await page.evaluate(() => {
          window.knRows = 0;
        });
        await last.click();
        await expect(page.getByText(selected.customer.name, { exact: true })).toBeVisible();
        await expect(button(page, pl.visit.back)).toBeVisible();
        expect(await page.evaluate(() => window.knRows)).toBe(0);
        expect(await page.evaluate(() => window.knVisitModels)).toBe(builds);
        await button(page, pl.visit.back).click();
        await openWeek(page);
        await button(page, 'Obłożenie').click();
        const grid = (from: string) => page.getByTestId('load-' + from + '-17');
        await checkTime(grid(monday), monday, addDays(monday, 6));
        await expect(
          page.getByText(pl.week.total.replace('{n}', '60'), { exact: true }),
        ).toBeVisible();
        const following = addDays(monday, 7);
        await button(page, pl.week.next).click();
        await checkTime(grid(following), following, addDays(following, 6));
        // The map uses standalone long weekdays, as does the selected day header.
        // Capture the cached map render, then check no other cells render on selection.
        await page.evaluate(() => {
          window.knWeekDates = [];
          Intl.DateTimeFormat = new Proxy(Intl.DateTimeFormat, {
            construct(target, args) {
              const formatter = Reflect.construct(target, args);
              if (args[1]?.weekday === 'long' && !args[1]?.month) {
                const format = formatter.format;
                Object.defineProperty(formatter, 'format', {
                  value(date: Date) {
                    window.knWeekDates.push(date.toISOString().slice(0, 10));
                    return format(date);
                  },
                });
              }
              return formatter;
            },
          });
        });
        await button(page, pl.week.previous).click();
        await expect(grid(monday)).toBeVisible();
        const rendered = await page.evaluate(() => window.knWeekDates);
        for (let i = 0; i < 7; i++) expect(rendered).toContain(addDays(monday, i));
        await grid(monday).click();
        await expect(page.getByTestId('resize-' + monday + '-9')).toBeVisible();
        const selectedDates = (await page.evaluate(() => window.knWeekDates)).slice(
          rendered.length,
        );
        // The header names the day together with its month now, so no weekday alone is formatted.
        await expect(page.getByTestId('calendar-date')).toContainText('Poniedziałek, 7 grudnia');
        expect(selectedDates.filter((date) => date !== monday)).toEqual([]);
        expect(reads).toEqual([
          monday + '/' + monday,
          next + '/' + next,
          monday + '/' + addDays(monday, 6),
          following + '/' + addDays(following, 6),
          monday + '/' + monday,
        ]);
        expect(blockReads).toEqual([monday, next, monday]);
        expect(details).toEqual([selected.id]);
      } finally {
        app.server.close();
      }
    });
  });
}
