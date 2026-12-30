import React, { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Calendar } from '../src/api';
import type { LoadDay } from '../src/calendarLoad';
import { CalendarNavigation } from '../src/calendarNavigation';
import { todayIn } from '../src/day';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { WeekScreen } from '../src/screens/WeekScreen';
import { WeekStrip, WEEKS } from '../src/screens/WeekStrip';

type NodeProps = {
  children?: ReactNode;
  testID?: string;
  accessibilityLabel?: string;
  accessibilityState?: { selected: boolean };
  onPress?: () => void;
  onScrollBeginDrag?: () => void;
  onScroll?: (event: object) => void;
  onScrollEndDrag?: () => void;
  days?: LoadDay[];
  timeZone?: string;
  today?: string;
};
const mounted = new Set<NodeProps>();
function Control(props: NodeProps) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return typeof props.children === 'object' ? props.children : null;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Platform: { OS: 'ios' },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  ScrollView: Control,
  Text: Control,
  View: Control,
}));
vi.mock('../src/ui', () => ({ Pressable: Control, colors: {} }));
vi.mock('../src/usePagerDrag', () => ({ weekStripId: 'week-strip' }));
vi.mock('../src/screens/LoadGrid', () => ({ LoadGrid: Control }));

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

const zone = 'Europe/Warsaw';
const today = todayIn(zone, new Date('2026-12-31T23:15:00Z'));
function strip() {
  const onDate = vi.fn();
  const onOpen = vi.fn();
  const render = (date: string) =>
    act(() =>
      root.render(
        h(WeekStrip, {
          strip: { current: null },
          date,
          today,
          locale: 'en',
          weekday: (d) => d,
          onDate,
          onOpen,
        }),
      ),
    );
  render(today);
  return { render, onDate, onOpen };
}
function swipe() {
  const pages = [...mounted].find((p) => p.testID === 'week-pages')!;
  act(() => {
    pages.onScrollBeginDrag!();
    pages.onScroll!({ nativeEvent: { contentOffset: { x: (WEEKS + 1) * (320 - 24) } } });
    pages.onScrollEndDrag!();
  });
}

it('keeps Friday selected across New Year and opens it on a second tap', () => {
  const { render, onDate, onOpen } = strip();
  const days = () => [...mounted].filter((p) => p.testID?.startsWith('day-'));
  expect(
    days()
      .map((p) => p.testID)
      .sort(),
  ).toEqual([
    'day-2026-12-28',
    'day-2026-12-29',
    'day-2026-12-30',
    'day-2026-12-31',
    'day-2027-01-01',
    'day-2027-01-02',
    'day-2027-01-03',
  ]);
  swipe();
  act(() => {
    vi.advanceTimersByTime(150);
  });
  expect(onDate.mock.calls).toEqual([['2027-01-08']]);
  render('2027-01-08');
  const selected = days().filter((p) => p.accessibilityState?.selected);
  expect(selected).toHaveLength(1);
  expect(selected[0]?.accessibilityLabel).toMatch(/Friday.*8 January/i);
  selected[0]!.onPress!();
  expect(onOpen).toHaveBeenCalledOnce();
  expect(onDate).toHaveBeenCalledOnce();
});

it.each(['2026-12-31', '2035-01-01'])(
  'does not undo a calendar selection of %s while a swipe settles',
  (date) => {
    const { render, onDate } = strip();
    swipe();
    render(date);
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(onDate).not.toHaveBeenCalled();
    expect([...mounted].find((p) => p.testID === 'day-' + date)?.accessibilityState?.selected).toBe(
      true,
    );
  },
);

function overview(locale: keyof typeof DICTIONARIES) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'calendarRange');
  const render = async (timeZone: string) => {
    read.mockImplementation(async (_, __, from, to): Promise<Calendar> => ({
      from,
      to,
      location: {
        id: 'loc',
        name: 'Salon',
        timezone: timeZone,
        currency: 'PLN',
        slotStepMinutes: 15,
      },
      staff: [],
      appointments: [],
      blocks: [],
      timeOff: [],
    }));
    await act(async () =>
      root.render(
        h(CalendarNavigation, {
          timeZone,
          children: h(WeekScreen, {
            api,
            locale,
            t: DICTIONARIES[locale],
            date: today,
            today,
            salon: {
              orgId: 'org',
              orgName: 'Org',
              locationId: 'loc',
              locationName: 'Salon',
              city: '',
              role: 'owner',
              currency: 'PLN',
            },
            viewport: { current: null },
            renderGrid: () => null,
            onOpenDay: vi.fn(),
            onBack: vi.fn(),
          }),
        }),
      ),
    );
  };
  return { read, render };
}
const grid = () => [...mounted].find((p) => p.days);
it.each(LOCALES)('reads Monday through Sunday and announces both years in %s', async (locale) => {
  const { read, render } = overview(locale);
  await render(zone);
  expect(read.mock.calls).toEqual([['org', 'loc', '2026-12-28', '2027-01-03']]);
  expect([...mounted].some((p) => /2026.*2027/.test(p.accessibilityLabel ?? ''))).toBe(true);
  expect(grid()).toMatchObject({ timeZone: zone, today: '2027-01-01' });
  const press = () =>
    [...mounted].find((p) => p.accessibilityLabel === DICTIONARIES[locale].week.next)!.onPress!();
  act(() => {
    press();
    press();
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(110);
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenLastCalledWith('org', 'loc', '2027-01-11', '2027-01-17');
  expect(grid()?.days?.[0]?.date).toBe('2027-01-11');
});

it('reloads local weekly summaries when the salon changes zone on the same date', async () => {
  const { read, render } = overview('en');
  await render(zone);
  await render('Asia/Tokyo');
  expect(read).toHaveBeenCalledTimes(2);
  expect(grid()?.timeZone).toBe('Asia/Tokyo');
});
