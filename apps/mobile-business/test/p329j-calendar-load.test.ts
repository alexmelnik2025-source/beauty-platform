import React, { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { onTestFinished, expect, it, vi } from 'vitest';
import { BusinessApi, type Calendar } from '../src/api';
import { bestWindows, weekLoad, type LoadDay } from '../src/calendarLoad';
import { CalendarNavigation } from '../src/calendarNavigation';
import { DICTIONARIES } from '../src/i18n';
import { WeekScreen } from '../src/screens/WeekScreen';

const monday = '2026-12-28';
const tuesday = '2026-12-29';
function calendar(id: string, timezone = 'Europe/Warsaw'): Calendar {
  return {
    from: monday,
    to: '2027-01-03',
    location: { id, name: id, timezone, currency: 'PLN', slotStepMinutes: 15 },
    staff: [
      {
        id: 'a',
        displayName: 'A',
        days: [monday, tuesday].map((date) => ({
          date,
          intervals: [{ start: '00:00', end: '01:00' }],
        })),
      },
    ],
    appointments: [],
    timeOff: [],
    blocks: [
      {
        id: 'block',
        locationId: id,
        staffId: null,
        start: '2026-12-28T23:00:00Z',
        end: '2026-12-28T23:30:00Z',
        date: timezone === 'UTC' ? monday : tuesday,
        time: timezone === 'UTC' ? '23:00' : '00:00',
        reason: null,
        seriesId: null,
        version: 1,
        deleted: false,
        updatedAt: '2026-12-27T12:00:00Z',
      },
    ],
  };
}

it('clips free windows at local midnight and drops yesterday’s blocks from historical load', () => {
  const response = calendar('first');
  const days = weekLoad(response, monday, tuesday);
  expect(days[1]?.percent).toBe(50);
  expect(bestWindows(days, tuesday, 35)).toEqual([{ date: tuesday, start: 35, end: 60 }]);
  const later = weekLoad(response, monday, '2026-12-30');
  expect(later[1]?.percent).toBe(0);
  expect(bestWindows(later, '2026-12-30', 0)).toEqual([]);
  expect(days[1]?.percent).toBe(50);
});

// Keep the real request lifecycle and weekLoad, observing only the grid's mounted data.
const alertShown = vi.fn();
let visible: LoadDay[] | undefined;
vi.mock('../src/screens/LoadGrid', () => ({
  LoadGrid({ days }: { days: LoadDay[] }) {
    useLayoutEffect(() => {
      visible = days;
      return () => {
        visible = undefined;
      };
    }, [days]);
    return null;
  },
}));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  ScrollView: ({ children }: { children: ReactNode }) => children,
  Text: ({ accessibilityRole }: { accessibilityRole?: string }) => {
    if (accessibilityRole === 'alert') alertShown();
    return null;
  },
  View: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/ui', () => ({ Pressable: () => null }));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');

function overview() {
  alertShown.mockClear();
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  onTestFinished(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  let resolve!: (value: Calendar) => void;
  let reject!: (error: Error) => void;
  const pending = new Promise<Calendar>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  const read = vi.spyOn(api, 'calendarRange').mockReturnValueOnce(pending);
  async function show(data: Calendar, today: string) {
    await act(async () =>
      root.render(
        h(CalendarNavigation, {
          timeZone: data.location.timezone,
          children: h(WeekScreen, {
            api,
            locale: 'ru',
            t: DICTIONARIES.ru,
            date: monday,
            today,
            salon: {
              orgId: 'org',
              orgName: 'Org',
              locationId: data.location.id,
              locationName: data.location.name,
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
  }
  return { show, read, resolve, reject };
}

it('keeps the new salon’s local hours when the previous salon replies last', async () => {
  const { show, read, resolve } = overview();
  const first = calendar('first');
  const second = calendar('second', 'UTC');
  await show(first, tuesday);
  read.mockResolvedValueOnce(second);
  await show(second, tuesday);
  expect(read).toHaveBeenLastCalledWith('org', 'second', monday, second.to);
  expect(visible?.[1]?.percent).toBe(0);
  await act(async () => resolve(first));
  expect(visible?.[1]?.free).toEqual([{ start: 0, end: 60 }]);
});

it('keeps the recalculated week when yesterday’s request fails after midnight', async () => {
  const { show, read, reject } = overview();
  const data = calendar('first');
  await show(data, tuesday);
  read.mockResolvedValueOnce(data);
  await show(data, '2026-12-30');
  expect(read).toHaveBeenCalledTimes(2);
  expect(visible?.[1]?.percent).toBe(0);
  await act(async () => reject(new Error('offline')));
  expect(alertShown).not.toHaveBeenCalled();
  expect(visible?.[1]?.percent).toBe(0);
});
