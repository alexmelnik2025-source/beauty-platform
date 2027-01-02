import React, { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Calendar } from '../src/api';
import { CalendarNavigation } from '../src/calendarNavigation';
import { DICTIONARIES, fill } from '../src/i18n';
import { WeekScreen } from '../src/screens/WeekScreen';

type Control = {
  testID?: string;
  style?: { width?: number; marginHorizontal?: number }[];
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityRole?: string;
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
  useWindowDimensions: () => ({ width: 320, fontScale: 1 }),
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
function empty(from: string, to: string): Calendar {
  return {
    from,
    to,
    location: {
      id: 'loc',
      name: 'Salon',
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      slotStepMinutes: 15,
    },
    appointments: [],
    blocks: [],
    timeOff: [],
    staff: [],
  };
}
async function renderWeek(read: BusinessApi['calendarRange'], today: string) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'calendarRange').mockImplementation(read);
  const onOpenDay = vi.fn();
  await act(async () =>
    root.render(
      h(CalendarNavigation, {
        timeZone: 'Europe/Warsaw',
        children: h(WeekScreen, {
          api,
          t,
          locale: 'en',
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
          onOpenDay,
          onBack: vi.fn(),
        }),
      }),
    ),
  );
  return onOpenDay;
}
const texts = () => [...mounted].flatMap((c) => React.Children.toArray(c.children));
const byId = (id: string) => [...mounted].find((c) => c.testID === id);
function button(name: string) {
  const control = [...mounted].find(
    (c) => c.accessibilityRole === 'button' && (c.testID === name || c.accessibilityLabel === name),
  );
  if (!control?.onPress) throw new Error('Missing button ' + name);
  return control;
}

async function browse(label: string) {
  act(() => button(label).onPress!());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(100);
  });
}
const days = () => [...mounted].filter((c) => c.testID?.startsWith('load-day-'));

it('retries the January range without relabelling December cells and returns to the cached empty week', async () => {
  const read = vi
    .fn<BusinessApi['calendarRange']>()
    .mockResolvedValueOnce(empty('2026-12-28', '2027-01-03'))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(empty('2027-01-04', '2027-01-10'));
  const open = await renderWeek(read, '2026-12-31');
  expect(texts()).toContain('2026–2027');
  expect(days()).toHaveLength(7);
  expect(days().every((day) => day.accessibilityLabel?.includes(t.week.closed))).toBe(true);
  expect(byId('load-map')?.style).toContainEqual(expect.objectContaining({ marginHorizontal: 6 }));
  await browse(t.week.next);
  expect([...mounted].some((c) => c.accessibilityRole === 'alert')).toBe(true);
  expect(byId('load-day-2027-01-04')).toBeUndefined();
  act(() => button('load-day-2027-01-01').onPress!());
  expect(open).toHaveBeenLastCalledWith('2027-01-01');
  await act(async () => button(t.retry).onPress!());
  expect([...mounted].some((c) => c.accessibilityRole === 'alert')).toBe(false);
  expect(texts()).not.toContain('2026–2027');
  expect(texts()).toContain('2027');
  expect(byId('load-day-2026-12-28')).toBeUndefined();
  act(() => button('load-day-2027-01-10').onPress!());
  expect(open).toHaveBeenLastCalledWith('2027-01-10');
  await browse(t.week.previous);
  expect(texts()).toContain('2026–2027');
  expect(days().map((c) => c.testID)).toEqual(
    [
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ].map((d) => 'load-day-' + d),
  );
  expect(read.mock.calls.map((call) => call.slice(2))).toEqual([
    ['2026-12-28', '2027-01-03'],
    ['2027-01-04', '2027-01-10'],
    ['2027-01-04', '2027-01-10'],
  ]);
});

it.each([
  ['2027-03-22', '2027-03-28', 3, '2027-03-29', '2027-04-04'],
  ['2027-10-25', '2027-10-31', 2, '2027-11-01', '2027-11-07'],
] as const)(
  'places a 01:15 UTC block in the Warsaw hour on %s week and opens Sunday at 320px',
  async (monday, sunday, hour, next, last) => {
    const calendar = empty(monday, sunday);
    calendar.staff = [
      {
        id: 'a',
        displayName: 'A',
        days: [{ date: sunday, intervals: [{ start: '01:00', end: '05:00' }] }],
      },
    ];
    calendar.blocks = [
      {
        id: 'block',
        locationId: 'loc',
        staffId: null,
        start: sunday + 'T01:15:00Z',
        end: sunday + 'T01:45:00Z',
        date: sunday,
        time: '0' + hour + ':15',
        reason: null,
        seriesId: null,
        version: 1,
        deleted: false,
        updatedAt: monday + 'T12:00:00Z',
      },
    ];
    const read = vi
      .fn<BusinessApi['calendarRange']>()
      .mockResolvedValueOnce(calendar)
      .mockResolvedValueOnce(empty(next, last));
    const open = await renderWeek(read, sunday);
    expect(read).toHaveBeenCalledWith('org', 'loc', monday, sunday);
    const cell = button('load-' + sunday + '-' + hour);
    expect(cell.accessibilityLabel).toBe(
      'Sunday 0' + hour + ':00, ' + fill(t.week.busy, { busy: '1', total: '1' }),
    );
    expect(
      [...mounted].filter((c) => c.testID?.endsWith('-' + hour) && c.testID.startsWith('load-')),
    ).toHaveLength(7);
    expect(byId('load-map')?.style).toContainEqual(
      expect.objectContaining({ marginHorizontal: 0 }),
    );
    expect(
      [...mounted].find(
        (c) =>
          c.children === String(hour) &&
          Array.isArray(c.style) &&
          c.style.some((s) => s?.width === 12),
      ),
    ).toBeDefined();
    act(() => cell.onPress!());
    expect(open).toHaveBeenCalledExactlyOnceWith(sunday);
    await browse(t.week.next);
    expect(read).toHaveBeenLastCalledWith('org', 'loc', next, last);
    expect(byId('load-' + sunday + '-' + hour)).toBeUndefined();
    expect(days()).toHaveLength(7);
    expect(button('load-day-' + next).accessibilityLabel).toContain(t.week.closed);
  },
);
