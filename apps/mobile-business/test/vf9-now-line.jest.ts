import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { AppState, useWindowDimensions } from 'react-native';
import { CalendarNow, HourScale, NowLine, nowMinute, watchMinutes } from '../src/CalendarNowLine';

jest.mock('react-native', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  const host =
    (tag: string) =>
    ({ testID, style, children }: { testID?: string; style: object[]; children?: ReactNode }) => {
      const { top } = Object.assign({}, ...style) as { top: number };
      return react.createElement(tag, { 'data-testid': testID, 'data-top': top }, children);
    };
  return {
    AppState: { currentState: 'active', addEventListener: jest.fn() },
    StyleSheet: { create: (styles: unknown) => styles },
    Text: host('span'),
    View: host('div'),
    useWindowDimensions: jest.fn(),
  };
});
jest.mock('../src/ui', () => jest.requireActual<object>('../src/colors'));

const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const date = '2026-12-25';
const timezone = 'Europe/Warsaw';
const remove = jest.fn();
let change: (state: string) => void;

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(AppState.addEventListener).mockImplementation((_, listener) => {
    change = listener as typeof change;
    return { remove } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.clearAllMocks();
});

/** The hour scale and two specialists of a salon open 18:00–21:00. */
function render(now: string, { fontScale = 1, scale = 1.2 } = {}) {
  jest.setSystemTime(new Date(now));
  jest
    .mocked(useWindowDimensions)
    .mockReturnValue({ width: 320, height: 640, scale: 1, fontScale });
  const hours = { begin: 18 * 60, finish: 21 * 60, scale };
  const html = renderToStaticMarkup(
    createElement(CalendarNow, {
      date,
      timezone,
      children: [
        createElement(HourScale, { ...hours, key: 'scale' }),
        createElement(NowLine, { ...hours, key: 'a' }),
        createElement(NowLine, { ...hours, key: 'b' }),
      ],
    }),
  );
  return {
    labels: Array.from(html.matchAll(/<span[^>]*>([^<]*)/g), (m) => m[1]),
    lines: Array.from(html.matchAll(/calendar-now-line" data-top="([\d.]+)"/g), (m) =>
      Number(m[1]),
    ),
    time: Number(html.match(/calendar-now-time" data-top="(-?[\d.]+)"/)?.[1]),
  };
}

it('uses the salon time zone and leaves yesterday at its midnight', () => {
  expect(nowMinute(date, timezone, new Date('2026-12-25T18:40:59Z'))).toBe(19 * 60 + 40);
  expect(nowMinute(date, timezone, new Date('2026-12-25T22:59:59Z'))).toBe(23 * 60 + 59);
  expect(nowMinute(date, timezone, new Date('2026-12-25T23:00:00Z'))).toBeNaN();
  expect(nowMinute('2026-12-26', timezone, new Date('2026-12-25T23:00:00Z'))).toBe(0);
  expect(nowMinute(date, 'America/New_York', new Date('2026-12-26T00:40:00Z'))).toBe(19 * 60 + 40);
});

it('shows the exact time centred on one line height for every specialist', () => {
  const { labels, lines, time } = render('2026-12-25T18:40:00Z');
  expect(labels).toEqual(['18:00', '19:00', '20:00', '19:40']);
  expect(lines).toEqual([120, 120]);
  expect(time).toBe(113);
  expect(render('2026-12-25T18:41:00Z').labels).toContain('19:41');
});

it('hides only the hour covered by the time, also with 200% text', () => {
  expect(render('2026-12-25T18:00:00Z').labels).toEqual(['18:00', '20:00', '19:00']);
  expect(render('2026-12-25T17:55:00Z').labels).toEqual(['18:00', '20:00', '18:55']);
  expect(render('2026-12-25T18:20:00Z').labels).toEqual(['18:00', '19:00', '20:00', '19:20']);
  const large = { fontScale: 2, scale: 8 / 3 };
  expect(render('2026-12-25T18:10:00Z', large).labels).toEqual(['18:00', '20:00', '19:10']);
});

it.each([1, 2])('keeps the last minute inside the calendar at text size %s', (fontScale) => {
  const { lines, time } = render('2026-12-25T19:59:00Z', { fontScale });
  expect(lines).toHaveLength(2);
  expect(time + 14 * fontScale).toBeLessThanOrEqual(180 * 1.2);
});

it.each(['2026-12-25T16:59:00Z', '2026-12-25T20:00:00Z', '2026-12-24T18:40:00Z'])(
  'shows nothing outside the calendar hours or on another day (%s)',
  (now) => {
    const { labels, lines } = render(now);
    expect(labels).toEqual(['18:00', '19:00', '20:00']);
    expect(lines).toEqual([]);
  },
);

it('ticks on the minute, stops in the background and catches up on return', () => {
  jest.setSystemTime(new Date('2026-12-25T18:40:45Z'));
  const tick = jest.fn();
  const stop = watchMinutes(tick);
  jest.advanceTimersByTime(14_900);
  expect(tick).not.toHaveBeenCalled();
  jest.advanceTimersByTime(200);
  expect(tick).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(60_000);
  expect(tick).toHaveBeenCalledTimes(2);
  change('background');
  expect(jest.getTimerCount()).toBe(0);
  change('active');
  expect(tick).toHaveBeenCalledTimes(3);
  expect(jest.getTimerCount()).toBe(1);
  stop();
  expect(jest.getTimerCount()).toBe(0);
  expect(remove).toHaveBeenCalledTimes(1);
});
