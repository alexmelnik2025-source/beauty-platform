import { afterEach, expect, it, vi } from 'vitest';
import type { Calendar } from '../src/api';
import { useCalendarJump } from '../src/calendarNavigation';

const nav = vi.hoisted(() => ({
  jump: { current: null as unknown },
  strip: { current: null as unknown },
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useContext: () => nav,
  useLayoutEffect: (run: () => void) => run(),
}));
vi.mock('react-native', () => ({ useWindowDimensions: () => ({ width: 320, fontScale: 2 }) }));
afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([
  ['2026-12-31', '2027-01-01'],
  ['2028-02-29', '2028-03-01'],
])('ignores a detached strip when jumping from %s to %s', (from, date) => {
  const frame = vi.fn((_: () => void) => 1);
  vi.stubGlobal('requestAnimationFrame', frame);
  const scrollTo = vi.fn();
  const measureLayout = vi.fn(
    (_: unknown, _done: (x: number, y: number, width: number, height: number) => void) => {},
  );
  nav.strip.current = { measureLayout };
  nav.jump.current = {
    date,
    hour: 12,
    viewport: { current: { getInnerViewRef: () => ({}), scrollTo } },
  };
  const day = {
    from,
    staff: [],
    appointments: [],
    location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
  } as unknown as Calendar;
  useCalendarJump(day, date, null);
  expect(frame).not.toHaveBeenCalled();
  useCalendarJump({ ...day, from: date }, date, null);
  frame.mock.calls[0]![0]();
  nav.strip.current = null;
  measureLayout.mock.calls[0]![1](0, 24, 320, 44);
  expect(scrollTo).not.toHaveBeenCalled();
  expect(nav.jump.current).toMatchObject({ date, hour: 12 });
});
