import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import type { Calendar } from '../src/api';
import {
  CalendarNavigation,
  useCalendarJump,
  useCalendarNavigation,
} from '../src/calendarNavigation';

jest.mock('react-native', () => ({
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
let nav: ReturnType<typeof useCalendarNavigation>;
const date = '2029-01-01';
const empty = {
  from: date,
  location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
  staff: [],
  appointments: [],
} as unknown as Calendar;
const frame = jest.fn((_callback: () => void) => 1);
const measureLayout = jest.fn(
  (_content: object, _done: (x: number, y: number, width: number, height: number) => void) => {},
);
const scrollTo = jest.fn();

function Day({ calendar }: { calendar: Calendar | null }) {
  nav = useCalendarNavigation();
  useCalendarJump(calendar, date, null);
  return null;
}
function show(calendar: Calendar | null) {
  act(() =>
    root.render(
      h(CalendarNavigation, { timeZone: 'Europe/Warsaw', children: h(Day, { calendar }) }),
    ),
  );
}
function selectHour(hour: number) {
  nav.jump.current = {
    date,
    hour,
    viewport: { current: { getInnerViewRef: () => ({}), scrollTo } },
  } as unknown as NonNullable<typeof nav.jump.current>;
}
beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: frame,
    cancelAnimationFrame: jest.fn(),
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
  show(null);
  nav.strip.current = { measureLayout } as unknown as typeof nav.strip.current;
  selectHour(12);
});
afterEach(() => {
  act(() => root.unmount());
  for (const key of [
    'window',
    'IS_REACT_ACT_ENVIRONMENT',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ])
    Reflect.deleteProperty(globalThis, key);
});

it('waits for complete January data after December and scrolls once on an empty day', () => {
  show({ ...empty, from: '2028-12-31' });
  expect(frame).not.toHaveBeenCalled();
  const staff = [{ id: 'a', days: [] }];
  for (const partial of [
    { from: date },
    { ...empty, staff: [{ id: 'a' }] },
    { ...empty, staff, appointments: undefined },
    { ...empty, staff, location: undefined },
  ]) {
    show(partial as unknown as Calendar);
    frame.mock.calls.at(-1)![0]();
    measureLayout.mock.calls.at(-1)![1](0, 20, 320, 44);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(nav.jump.current?.hour).toBe(12);
  }
  show(empty);
  frame.mock.calls.at(-1)![0]();
  const measured = measureLayout.mock.calls.at(-1)![1];
  measured(0, 20, 320, 44);
  measured(0, 20, 320, 44);
  expect(scrollTo).toHaveBeenCalledTimes(1);
  expect(scrollTo).toHaveBeenCalledWith({ y: 64, animated: false });
  expect(nav.jump.current).toBeNull();
});

it('ignores a late measurement after a second tap and after leaving the day', () => {
  show(empty);
  frame.mock.calls[0]![0]();
  selectHour(15);
  measureLayout.mock.calls[0]![1](0, 20, 320, 44);
  expect(nav.jump.current?.hour).toBe(15);
  show({ ...empty });
  frame.mock.calls[1]![0]();
  act(() => root.render(null));
  measureLayout.mock.calls[1]![1](0, 20, 320, 44);
  expect(scrollTo).not.toHaveBeenCalled();
});

it('uses the enlarged grid for the chosen hour at 200% text size', () => {
  show({
    ...empty,
    staff: [{ id: 'a', days: [{ date, intervals: [{ start: '09:00', end: '17:00' }] }] }],
  } as Calendar);
  frame.mock.calls[0]![0]();
  measureLayout.mock.calls[0]![1](0, 20, 320, 44);
  // Three hours, four 15-minute slots per hour, 40 px per slot.
  expect(scrollTo).toHaveBeenCalledWith({ y: 64 + 3 * 4 * 40, animated: false });
});
