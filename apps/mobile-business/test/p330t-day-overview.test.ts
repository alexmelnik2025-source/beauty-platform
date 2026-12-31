import { act, createElement, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Calendar, ServiceList } from '../src/api';
import { dayWindows, overview } from '../src/dayOverview';
import { dayPlanText } from '../src/dayPlan';
import { pl } from '../src/locales/pl';
import { DayOverview } from '../src/screens/DayOverview';

const date = '2027-03-28';
const zone = 'Europe/Warsaw';
function calendar(day = date) {
  return {
    location: { timezone: zone, currency: 'PLN' },
    appointments: [],
    staff: [
      {
        id: 'a',
        displayName: 'Ada',
        days: [{ date: day, intervals: [{ start: '01:00', end: '04:00' }] }],
      },
    ],
  } as unknown as Calendar;
}
const services = [{ active: true, durationMinutes: 30, staffIds: ['a'] }] as ServiceList;

it('keeps working hours and a salon block in the shared plan with zero visits', () => {
  expect(overview([], date, true)).toEqual({
    visits: 0,
    clients: 0,
    arrived: 0,
    expected: 0,
    earned: 0,
  });
  expect(
    dayPlanText(
      {
        salon: 'Salon',
        title: date,
        working: [{ name: 'Ada', hours: '01:00–04:00' }],
        visits: [],
        blocks: [
          {
            id: 'b',
            start: '01:45',
            end: '03:15',
            staffId: null,
            staff: null,
            reason: null,
            seriesId: null,
          },
        ],
      },
      {
        ...pl.day,
        blocks: pl.blocks.title,
        wholeSalon: pl.blocks.wholeSalon,
        awaitingApproval: pl.visit.awaitingApproval,
      },
    ),
  ).toBe(
    [
      'Salon — ' + date,
      '',
      'Pracują: Ada 01:00–04:00',
      '',
      pl.day.empty,
      '',
      pl.blocks.title + ':',
      '01:45–03:15 · ' + pl.blocks.wholeSalon,
    ].join('\n'),
  );
});

it('splits the spring gap and rounds up past the last full half-hour before the jump', () => {
  const windows = (time: string) =>
    dayWindows(calendar(), services, date, null, new Date(date + 'T' + time + 'Z'));
  expect(windows('00:30:00')).toMatchObject([
    { start: 90, end: 120 },
    { start: 180, end: 240 },
  ]);
  expect(windows('00:30:00.001')).toMatchObject([{ start: 180, end: 240 }]);
});
it('uses local time on both passes through the repeated autumn hour', () => {
  const day = '2027-10-31';
  for (const time of ['00:15', '01:15']) {
    expect(
      dayWindows(calendar(day), services, day, null, new Date(day + 'T' + time + ':00Z')),
    ).toMatchObject([{ start: 135, end: 240 }]);
  }
});

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  onPress: () => void;
  'aria-expanded'?: boolean;
  numberOfLines?: number;
  style?: { flexBasis?: number; minHeight?: number };
};
let fontScale = 1;
let tile: Control;
let retry: Control | undefined;
const texts: Control[] = [];
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  useWindowDimensions: () => ({ fontScale }),
  View: ({ children }: Control) => children,
  Text: (props: Control) => {
    texts.push(props);
    return null;
  },
}));
vi.mock('../src/ui', async () => ({
  BusinessNetworkContext: (await import('react')).createContext(null),
  colors: {},
  Card: ({ children }: Control) => children,
  Pressable: (props: Control) => {
    tile = props;
    return props.children;
  },
  Button: (props: Control) => {
    retry = props;
    return null;
  },
}));
vi.mock('../src/screens/WaitlistSection', () => ({}));
vi.mock('../src/screens/TillCloseSection', () => ({
  dayRead: (_: AbortSignal, request: Promise<unknown>) => request,
}));

type Root = { render(node: ReactNode): void; unmount(): void };
const { createRoot } = await vi.importActual<{ createRoot(container: object): Root }>(
  'react-dom/client',
);
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(date + 'T00:15:00Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  fontScale = 1;
  retry = undefined;
  texts.length = 0;
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
async function render(read: () => Promise<unknown>) {
  const props = {
    api: { services: read },
    salon: { orgId: 'o', locationId: 'l', role: 'owner' },
    date,
    today: date,
    calendar: calendar(),
    t: pl,
    locale: 'pl',
    canWait: false,
    canReport: true,
    ownDay: false,
    mineId: null,
  } as unknown as ComponentProps<typeof DayOverview>;
  await act(async () => root.render(createElement(DayOverview, props)));
}
it.each([
  { response: null },
  { response: [{ active: true, durationMinutes: 30 }] },
  { response: [{ active: true, staffIds: ['a'] }] },
])(
  'allows retry for incomplete services $response and accepts an empty list',
  async ({ response }) => {
    const read = vi.fn().mockResolvedValueOnce(response).mockResolvedValue([]);
    await render(read);
    act(() => tile.onPress());
    expect(retry).toBeDefined();
    await act(async () => {
      retry!.onPress();
      retry!.onPress();
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(texts.some((t) => t.children === pl.day.noWindows)).toBe(true);
  },
);
it('keeps both tiles in one row at 130% in a 320px viewport', async () => {
  fontScale = 1.3;
  await render(async () => services);
  expect(tile.style?.flexBasis).toBeGreaterThan(0);
  expect(2 * tile.style!.flexBasis! + 6).toBeLessThanOrEqual(320 - 2 * 16 - 2 * 16);
});
it('ignores a late response and keeps the expanded tile readable after the clock jumps', async () => {
  fontScale = 2;
  let finish!: (value: ServiceList) => void;
  await render(
    () =>
      new Promise<ServiceList>((resolve) => {
        finish = resolve;
      }),
  );
  await render(async () => services);
  await act(async () => finish([]));
  expect(tile.accessibilityLabel).toBe('2 · ' + pl.day.windows);
  act(() => tile.onPress());
  expect(tile['aria-expanded']).toBe(true);
  // At double text size two tiles must wrap inside a 320px viewport with 16px margins and a 6px gap.
  expect(2 * (tile.style?.flexBasis ?? 0) + 6).toBeGreaterThan(320 - 2 * 16);
  expect(tile.style?.minHeight).toBeGreaterThanOrEqual(44);
  expect(texts.find((t) => t.children === pl.day.windowsToday)).toBeDefined();
  expect(texts.every((t) => t.numberOfLines === undefined)).toBe(true);
  act(() => vi.advanceTimersByTime(45 * 60000));
  expect(tile.accessibilityLabel).toBe('1 · ' + pl.day.windows);
});
