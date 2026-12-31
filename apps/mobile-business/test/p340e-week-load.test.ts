import React, { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Calendar } from '../src/api';
import { CalendarNavigation } from '../src/calendarNavigation';
import { addDays } from '../src/day';
import { DICTIONARIES } from '../src/i18n';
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
};
const mounted = new Set<NodeProps>();
function Control(props: NodeProps) {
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
  Platform: { OS: 'ios' },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  Image: Control,
  ScrollView: Control,
  Text: Control,
  View: Control,
}));
vi.mock('../src/ui', () => ({ Pressable: Control, colors: {} }));
vi.mock('../src/usePagerDrag', () => ({ weekStripId: 'week-strip' }));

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
const date = '2027-03-22';
const timeZone = 'Europe/Warsaw';
function empty(from: string): Calendar {
  return {
    from,
    to: addDays(from, 6),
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
  };
}
const byId = (id: string) => [...mounted].find((p) => p.testID === id);
const days = () => [...mounted].filter((p) => p.testID?.startsWith('load-day-'));
const press = (label: string) =>
  [...mounted].find((p) => p.accessibilityLabel === label)!.onPress!();
function overview(onlyStaffId?: string, anchor = date) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi
    .spyOn(api, 'calendarRange')
    .mockImplementation(async (_, __, from) => empty(from));
  const render = () =>
    act(async () =>
      root.render(
        h(CalendarNavigation, {
          timeZone,
          children: h(WeekScreen, {
            api,
            t,
            locale: 'en',
            date: anchor,
            today: date,
            onlyStaffId,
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
  return { read, render };
}

it.each([
  ['wrong week', empty('2027-03-15')],
  ['short range', { ...empty(date), to: '2027-03-27' }],
  ['missing visits', { ...empty(date), appointments: undefined }],
  ['missing team', { ...empty(date), staff: undefined }],
] as const)('retries %s instead of caching a closed personal schedule', async (_, response) => {
  const { read, render } = overview('a');
  read.mockResolvedValueOnce(response as Calendar);
  await render();
  expect(days()).toHaveLength(0);
  await act(async () => press(t.retry));
  expect(read).toHaveBeenCalledTimes(2);
  expect(days()).toHaveLength(7);
  for (const day of days()) expect(day.accessibilityLabel).toContain(t.week.closed);
});

it('keeps the newest week after two taps, a late reply and leaving the screen', async () => {
  const { read, render } = overview();
  let resolve!: (value: Calendar) => void;
  read.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await render();
  act(() => {
    press(t.week.next);
    press(t.week.next);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(110);
  });
  expect(read.mock.calls.map((call) => call.slice(2))).toEqual([
    [date, '2027-03-28'],
    ['2027-04-05', '2027-04-11'],
  ]);
  await act(async () => resolve(empty(date)));
  expect(days()).toHaveLength(7);
  expect(byId('load-day-2027-04-05')?.accessibilityLabel).toContain('Monday');
  read.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  act(() => press(t.week.next));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(110);
  });
  expect(read).toHaveBeenCalledTimes(3);
  act(() => root.render(null));
  await act(async () => resolve(empty('2027-04-12')));
  expect(mounted.size).toBe(0);
});

it.each([
  ['2027-03-28', true],
  ['2027-10-31', false],
] as const)('labels local hours and swipes by calendar days across %s', async (sunday, spring) => {
  const { read, render } = overview(undefined, sunday);

  const first = addDays(sunday, -6);
  const calendar = empty(first);
  calendar.staff = [
    {
      id: 'a',
      displayName: 'A',
      days: [{ date: sunday, intervals: [{ start: '01:00', end: '04:00' }] }],
    },
  ];
  read.mockResolvedValueOnce(calendar);
  await render();
  expect(days()).toHaveLength(7);
  const hour = byId('load-' + sunday + '-2')?.accessibilityLabel;
  expect(hour).toContain('Sunday 02:00');
  expect(hour?.includes(t.week.shut)).toBe(spring);
  expect(byId('load-' + sunday + '-3')?.accessibilityLabel).toContain('Sunday 03:00');
  const onDate = vi.fn();
  act(() =>
    root.render(
      h(WeekStrip, {
        strip: { current: null },
        date: sunday,
        today: date,
        locale: 'en',
        weekday: (d) => d,
        onDate,
        onOpen: vi.fn(),
      }),
    ),
  );
  expect(byId('day-' + sunday)?.accessibilityState?.selected).toBe(true);
  const pages = byId('week-pages')!;
  act(() => {
    pages.onScrollBeginDrag!();
    pages.onScroll!({ nativeEvent: { contentOffset: { x: (WEEKS + 1) * 296 } } });
    pages.onScrollEndDrag!();
    vi.advanceTimersByTime(150);
  });
  expect(onDate.mock.calls).toEqual([[addDays(sunday, 7)]]);
});
