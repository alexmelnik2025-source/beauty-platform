import React, { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Calendar } from '../src/api';
import {
  CalendarNavigation,
  useCalendarNavigation,
  useCalendarJump,
} from '../src/calendarNavigation';
import { calendarLoadWords } from '../src/locales/calendarLoadWords';
import { DICTIONARIES, fill } from '../src/i18n';
import { WeekScreen } from '../src/screens/WeekScreen';

type Control = {
  testID?: string;
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { selected?: boolean };
  accessibilityLiveRegion?: string;
  onPress?: () => void;
};
const mounted = new Set<Control>();
function Control(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  ScrollView: Control,
  View: Control,
  Text: Control,
}));
vi.mock('../src/ui', () => ({ Pressable: Control }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.en;
const timeZone = 'Europe/Warsaw';
let nav: ReturnType<typeof useCalendarNavigation>;
function Overview({ children }: { children: ReactNode }) {
  nav = useCalendarNavigation();
  return children;
}

async function start(date: string, today: string) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const calendar: Calendar = {
    from: date,
    to: date,
    location: {
      id: 'loc',
      name: 'Salon',
      timezone: timeZone,
      currency: 'PLN',
      slotStepMinutes: 15,
    },
    staff: [
      {
        id: 'a',
        displayName: 'Ana',
        days: [{ date, intervals: [{ start: '01:00', end: '05:00' }] }],
      },
    ],
    appointments: [],
    blocks: [],
    timeOff: [],
  };
  const read = vi
    .spyOn(api, 'calendarRange')
    .mockImplementation(async (_, __, from, to) => ({ ...calendar, from, to }));
  const onOpenDay = vi.fn();
  const scrollTo = vi.fn();
  const viewport = {
    current: { getInnerViewRef: () => ({}), scrollTo },
  } as unknown as React.ComponentProps<typeof WeekScreen>['viewport'];
  await act(async () =>
    root.render(
      h(CalendarNavigation, {
        timeZone,
        children: h(Overview, {
          children: h(WeekScreen, {
            api,
            t,
            locale: 'en',
            date,
            today,
            viewport,
            onOpenDay,
            salon: {
              orgId: 'org',
              orgName: 'Org',
              locationId: 'loc',
              locationName: 'Salon',
              city: '',
              role: 'owner',
              currency: 'PLN',
            },
            renderGrid: () => null,
            onBack: vi.fn(),
          }),
        }),
      }),
    ),
  );
  return { read, onOpenDay, calendar, scrollTo, viewport };
}

function button(name: string) {
  const item = [...mounted].find(
    (c) => c.accessibilityRole === 'button' && (c.testID === name || c.accessibilityLabel === name),
  );
  if (!item?.onPress) throw new Error('Missing button ' + name);
  return item;
}
async function press(name: string, times = 1) {
  const tap = button(name).onPress!;
  await act(async () => {
    for (let i = 0; i < times; i++) tap();
  });
}
const period = () =>
  [...mounted].find((c) => c.accessibilityLiveRegion === 'polite')?.accessibilityLabel;

it('skips December on a double tap, then returns to the salon date and its week', async () => {
  const today = '2026-12-31';
  const { read, onOpenDay } = await start('2026-11-30', today);
  await press(t.week.month);
  expect(period()).toBe('November 2026');
  expect(button(t.week.month).accessibilityState?.selected).toBe(true);
  read.mockClear();
  await press(t.day.nextMonth, 2);
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(period()).toBe('January 2027');
  expect(read.mock.calls.map((call) => call[2])).toEqual([
    '2026-12-28',
    '2027-01-04',
    '2027-01-11',
    '2027-01-18',
    '2027-01-25',
  ]);
  await press(t.day.previousMonth, 2);
  await press(calendarLoadWords.en.backToToday);
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(period()).toBe('December 2026');
  expect([...mounted].some((c) => c.accessibilityLabel === calendarLoadWords.en.backToToday)).toBe(
    false,
  );
  await press(t.week.title);
  expect(button(t.week.title).accessibilityState?.selected).toBe(true);
  const day = 'load-day-' + today;
  expect(button(day).accessibilityLabel).toContain(t.week.today);
  await press(day);
  expect(onOpenDay).toHaveBeenCalledExactlyOnceWith(today);
  expect(nav.jump.current).toBeNull();
});

function Day({ calendar }: { calendar: Calendar }) {
  useCalendarJump(calendar, calendar.from, null);
  return null;
}
it.each([
  ['2027-03-28', t.week.shut],
  ['2027-10-31', fill(t.week.busy, { busy: '0', total: '1' })],
])('hands the last tapped wall-clock hour to the day grid on %s', async (date, status) => {
  const { calendar, viewport, scrollTo, onOpenDay } = await start(date, date);
  const cell = 'load-' + date + '-';
  expect(button(cell + '2').accessibilityLabel).toBe('Sunday 02:00, ' + status);
  await press(cell + '1');
  await press(cell + '3');
  expect(onOpenDay).toHaveBeenLastCalledWith(date);
  expect(nav.jump.current).toEqual({ date, hour: 3, viewport });
  nav.strip.current = {
    measureLayout: (
      _: unknown,
      done: (x: number, y: number, width: number, height: number) => void,
    ) => done(0, 20, 320, 44),
  } as unknown as typeof nav.strip.current;
  const frame = vi.fn((_: () => void) => 1);
  vi.stubGlobal('requestAnimationFrame', frame);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  act(() => root.render(h(CalendarNavigation, { timeZone, children: h(Day, { calendar }) })));
  frame.mock.calls[0]![0]();
  // The grid keeps two local hours between 01:00 and 03:00 even on a clock change.
  expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 20 + 44 + 2 * 4 * 40, animated: false });
  expect(nav.jump.current).toBeNull();
});
