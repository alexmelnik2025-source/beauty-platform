import React, { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Calendar } from '../src/api';
import { CalendarNavigation } from '../src/calendarNavigation';
import { DICTIONARIES } from '../src/i18n';
import { bestWindows, loadHours, type LoadDay } from '../src/calendarLoad';
import { OfflineError } from '../src/network';
import { WeekScreen } from '../src/screens/WeekScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  onPress?: () => void;
  days?: LoadDay[];
};
const mounted = new Set<Control>();
function Control(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  ScrollView: Control,
  Text: Control,
  View: Control,
}));
vi.mock('../src/ui', () => ({ Pressable: Control }));
vi.mock('../src/screens/LoadGrid', () => ({ LoadGrid: Control }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const date = '2026-12-28';
const empty: Calendar = {
  from: date,
  to: '2027-01-03',
  location: {
    id: 'loc',
    name: 'Salon',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    slotStepMinutes: 15,
  },
  staff: [],
  appointments: [],
  blocks: [],
  timeOff: [],
};
function week() {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'calendarRange');
  const render = (today: string) =>
    act(async () => {
      root.render(
        h(CalendarNavigation, {
          timeZone: empty.location.timezone,
          children: h(WeekScreen, {
            api,
            locale: 'ru',
            t,
            date,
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
      );
    });
  return { read, render };
}

const t = DICTIONARIES.ru;
const tomorrow = '2026-12-29';
const scheduled: Calendar = {
  ...empty,
  staff: [
    {
      id: 'a',
      displayName: 'Anna',
      days: [{ date: tomorrow, intervals: [{ start: '09:00', end: '10:00' }] }],
    },
  ],
};
const grid = () => [...mounted].find((c) => c.days)?.days;
const texts = () => [...mounted].map((c) => c.children);

it('keeps the empty week after midnight when yesterday’s schedule arrives late', async () => {
  const { read, render } = week();
  let finish!: (value: Calendar) => void;
  const late = new Promise<Calendar>((resolve) => {
    finish = resolve;
  });
  read.mockReturnValueOnce(late).mockResolvedValueOnce(empty);
  await render(date);
  expect(texts()).toContain(t.loading);
  await render(tomorrow);
  expect(read).toHaveBeenCalledTimes(2);
  const days = grid()!;
  expect(days).toHaveLength(7);
  expect(days.map((d) => d.percent)).toEqual(Array(7).fill(null));
  expect(loadHours(days)).toEqual([]);
  expect(bestWindows(days, tomorrow, 0)).toEqual([]);
  await act(async () => {
    finish(scheduled);
    await late;
  });
  expect(grid()).toEqual(days);
});

it('retries the current week after a network error and ignores a late failure from yesterday', async () => {
  const { read, render } = week();
  let fail!: (error: Error) => void;
  const late = new Promise<Calendar>((_, reject) => {
    fail = reject;
  });
  read
    .mockReturnValueOnce(late)
    .mockRejectedValueOnce(new OfflineError())
    .mockResolvedValueOnce(scheduled);
  await render(date);
  await render(tomorrow);
  expect(texts()).toContain(t.error.network);
  expect(grid()).toBeUndefined();
  await act(async () => {
    [...mounted].find((c) => c.accessibilityLabel === t.retry)!.onPress!();
  });
  expect(read).toHaveBeenCalledTimes(3);
  expect(read).toHaveBeenLastCalledWith('org', 'loc', date, empty.to);
  expect(texts()).not.toContain(t.error.network);
  await act(async () => {
    fail(new OfflineError());
  });
  expect(texts()).not.toContain(t.error.network);
  const days = grid()!;
  expect(days[1]).toMatchObject({ date: tomorrow, percent: 0, working: 1 });
  expect(bestWindows(days, tomorrow, 570)).toEqual([{ date: tomorrow, start: 570, end: 600 }]);
});
