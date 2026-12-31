import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type TextProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CalendarNow, HourScale, NowLine } from '../src/CalendarNowLine';

// Track mounted labels and lines, including removals when the minute changes.
const mounted = new Map<string, TextProps>();
function Marker(props: TextProps) {
  useLayoutEffect(() => {
    const key = props.testID ?? String(props.children);
    mounted.set(key, props);
    return () => {
      mounted.delete(key);
    };
  }, [props]);
  return null;
}

vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  Text: Marker,
  View: Marker,
}));
vi.mock('../src/ui', () => ({ colors: {} }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  root = createRoot({
    nodeType: 1,
    tagName: 'DIV',
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function show(date: string, begin: number, finish: number) {
  const hours = { begin, finish, scale: 2 };
  act(() =>
    root.render(
      h(CalendarNow, {
        date,
        timezone: 'Europe/Warsaw',
        children: [h(HourScale, { key: 'hours', ...hours }), h(NowLine, { key: 'line', ...hours })],
      }),
    ),
  );
}
function expectTime(time: string, top: number) {
  expect(mounted.get('calendar-now-time')?.children).toBe(time);
  expect(StyleSheet.flatten(mounted.get('calendar-now-line')?.style)?.top).toBe(top);
}
function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

it('replaces the first hour at opening and restores the scale at closing with 200% text', () => {
  vi.setSystemTime(new Date('2026-12-31T07:59:59Z'));
  show('2026-12-31', 9 * 60, 10 * 60);
  expect([...mounted.keys()]).toEqual(['09:00']);
  advance(1100);
  expectTime('09:00', 0);
  expect(mounted.has('09:00')).toBe(false);
  advance(59 * 60_000);
  expectTime('09:59', 118);
  expect(StyleSheet.flatten(mounted.get('calendar-now-time')?.style)?.top).toBe(120 - 28);
  advance(60_000);
  expect([...mounted.keys()]).toEqual(['09:00']);
});

it('clears yesterday at Warsaw midnight and follows the selected day without another tick', () => {
  vi.setSystemTime(new Date('2026-12-31T22:59:59Z'));
  show('2026-12-31', 23 * 60, 24 * 60);
  expectTime('23:59', 118);
  advance(1100);
  expect([...mounted.keys()]).toEqual(['23:00']);
  show('2027-01-01', 0, 60);
  expectTime('00:00', 0);
  advance(60_000);
  expectTime('00:01', 2);
  show('2026-12-31', 0, 60);
  expect([...mounted.keys()]).toEqual(['00:00']);
  show('2027-01-01', 0, 60);
  expectTime('00:01', 2);
});
