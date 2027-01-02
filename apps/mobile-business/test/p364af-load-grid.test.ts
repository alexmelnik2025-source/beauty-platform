import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { LoadDay } from '../src/calendarLoad';
import { loadThemes } from '../src/colors';
import { addDays, dayTitle } from '../src/day';
import { DICTIONARIES } from '../src/i18n';
import { LoadGrid } from '../src/screens/LoadGrid';

const dimensions = vi.hoisted(() => ({ width: 320, fontScale: 1 }));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => dimensions,
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const monday = '2027-01-04';
const w = DICTIONARIES.en.week;

function day(index: number, percent: 0 | 100 | null): LoadDay {
  const working = percent === null ? 0 : 10000;
  const busy = percent === 100 ? working : 0;
  return {
    date: addDays(monday, index),
    visits: busy,
    waiting: 0,
    span: busy ? '09:00–10:00' : null,
    working,
    percent,
    hours: Array.from({ length: 24 }, (_, hour) =>
      hour === 9 ? { working, busy } : { working: 0, busy: 0 },
    ),
    free: percent === 0 ? [{ start: 540, end: 600 }] : [],
  };
}

function renderWeek(days: LoadDay[], fontScale: number) {
  dimensions.fontScale = fontScale;
  return renderToStaticMarkup(
    createElement(LoadGrid, {
      days,
      month: null,
      large: false,
      locale: 'en',
      w,
      today: '2027-01-03',
      timeZone: 'Europe/Warsaw',
      theme: loadThemes.light,
      onOpenDay: vi.fn(),
    }),
  );
}

function buttonLabel(html: string, id: string) {
  const buttons = html.match(new RegExp('<[^>]*data-testid="' + id + '"[^>]*>', 'g'));
  expect(buttons, id).toHaveLength(1);
  expect(buttons![0]).toContain('role="button"');
  return buttons![0]!.match(/aria-label="([^"]+)"/)?.[1];
}

it('shows seven free days and the first two openings for an empty schedule with staff', () => {
  const html = renderWeek(
    Array.from({ length: 7 }, (_, i) => day(i, 0)),
    1,
  );
  expect(html.match(/>0%</g)).toHaveLength(7);
  expect(html).toContain('Monday 09:00–10:00, Tuesday 09:00–10:00');
  expect(html).toContain('Visits this week: 0');
  expect(html).not.toContain(w.closed);
});

it.each([1, 2])(
  'keeps occupancy and screen reader labels aligned at 320px and scale %i',
  (scale) => {
    const days = ([null, 100, 0, 100, null, 0, 100] as const).map((percent, i) => day(i, percent));
    const html = renderWeek(days, scale);
    expect(Array.from(html.matchAll(/>(–|\d+%)</g), (m) => m[1])).toEqual([
      '–',
      '100%',
      '0%',
      '100%',
      '–',
      '0%',
      '100%',
    ]);
    expect(html).toContain('Visits this week: 30000');
    const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    days.forEach(({ date, percent }, i) => {
      const title = dayTitle(date, 'en');
      const label = buttonLabel(html, 'load-day-' + date);
      const hour = buttonLabel(html, 'load-' + date + '-9');
      if (percent === null) {
        expect(label).toBe(title + ': No visits · nobody works');
        expect(hour).toBe(weekdays[i] + ' 09:00, closed');
      } else {
        const visits = percent === 0 ? 'No visits' : 'visits: 10000 · 09:00–10:00';
        expect(label).toBe(title + ': ' + visits + ' · working: 10000 · ' + percent + '%');
        expect(hour).toBe(
          weekdays[i] + ' 09:00, ' + (percent === 0 ? '0' : '10000') + ' of 10000 busy',
        );
      }
    });
  },
);
