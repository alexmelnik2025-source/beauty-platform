import React, { act, createElement as h, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Calendar } from '../src/api';
import { calendarForTeam } from '../src/calendarColumns';
import {
  CalendarNavigation,
  useCalendarJump,
  useCalendarNavigation,
} from '../src/calendarNavigation';

vi.mock('react-native', () => ({ useWindowDimensions: () => ({ width: 320, fontScale: 2 }) }));

const date = '2027-01-04';
const salon = { locationId: 'loc', role: 'staff' } as const;
function day(count: number): Calendar {
  return {
    from: date,
    to: date,
    location: {
      id: 'loc',
      name: 'Salon',
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      slotStepMinutes: 15,
    },
    staff: Array.from({ length: count }, (_, i) => ({
      id: String(i),
      displayName: 'Staff ' + i,
      days: [{ date, intervals: [{ start: i === 0 ? '00:00' : '22:00', end: '24:00' }] }],
    })),
    appointments: [],
    blocks: [],
    timeOff: [],
  };
}

it.each([1, 20])(
  'keeps the selected schedule with %i staff when appointments are missing',
  (count) => {
    const response = day(count);
    Reflect.deleteProperty(response, 'appointments');
    const mine = String(count - 1);
    for (const everyone of [false, true]) {
      const result = calendarForTeam(response, [], salon, mine, everyone);
      expect(result.staff).toEqual([
        response.staff[count - 1],
        ...(everyone ? response.staff.slice(0, -1) : []),
      ]);
      expect(result.appointments).toEqual([]);
    }
    expect(calendarForTeam(response, [], { ...salon, role: 'owner' }, null).appointments).toEqual(
      [],
    );
  },
);

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([
  { hour: 0, staffId: null, rows: 0 },
  { hour: 23, staffId: null, rows: 23 },
  // Sunday absence ends exactly at midnight in Warsaw, or one minute later.
  { hour: 23, staffId: '19', end: '23:00', rows: 1 },
  { hour: 23, staffId: '19', end: '23:01', rows: 23 },
])(
  'jumps from week to hour $hour for $staffId once after Monday loads',
  ({ hour, staffId, rows, end }) => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('window', { HTMLIFrameElement: class {} });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const frame = vi.fn((_callback: () => void) => 1);
    vi.stubGlobal('requestAnimationFrame', frame);
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const root = createRoot({
      nodeType: 11,
      addEventListener: vi.fn(),
      ownerDocument: { addEventListener: vi.fn() },
    });
    let nav!: ReturnType<typeof useCalendarNavigation>;
    function Day({ calendar }: { calendar: Calendar | null }) {
      nav = useCalendarNavigation();
      useCalendarJump(calendar, date, staffId);
      return null;
    }
    function show(calendar: Calendar | null) {
      act(() =>
        root.render(
          h(CalendarNavigation, { timeZone: 'Europe/Warsaw', children: h(Day, { calendar }) }),
        ),
      );
    }
    try {
      show(null);
      const scrollTo = vi.fn();
      const viewport = { current: { getInnerViewRef: () => ({}), scrollTo } };
      nav.strip.current = {
        measureLayout: (_: unknown, done: (x: number, y: number, w: number, h: number) => void) =>
          done(0, 30, 320, 50),
      } as unknown as typeof nav.strip.current;
      nav.jump.current = {
        date,
        hour,
        viewport: viewport as unknown as NonNullable<typeof nav.jump.current>['viewport'],
      };
      show({ ...day(20), from: '2027-01-03' });
      show(null);
      expect(frame).not.toHaveBeenCalled();
      const loaded = day(20);
      if (staffId && end)
        loaded.timeOff.push({
          id: 'off',
          staffId,
          note: null,
          start: '2027-01-03T22:00:00Z',
          end: '2027-01-03T' + end + ':00Z',
        });
      show(loaded);
      frame.mock.calls[0]![0]();
      show(day(20));
      expect(frame).toHaveBeenCalledOnce();
      // Twofold text size gives each 15-minute slot 40 pixels.
      expect(scrollTo.mock.calls).toEqual([[{ y: 80 + rows * 160, animated: false }]]);
      expect(nav.jump.current).toBeNull();
    } finally {
      act(() => root.unmount());
    }
  },
);
