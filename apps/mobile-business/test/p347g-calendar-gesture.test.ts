import { createElement, type ReactNode } from 'react';
import { View, type GestureResponderEvent } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Calendar } from '../src/api';
import { CalendarGrid } from '../src/CalendarGrid';
import { gridScale } from '../src/calendarLoad';
import { DICTIONARIES } from '../src/i18n';

vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...web,
    useWindowDimensions: () => ({ width: 390, height: 800, scale: 1, fontScale: 1 }),
    View: vi.fn((props) => createElement(web.View, props)),
  };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

function calendar() {
  vi.useFakeTimers();
  const t = DICTIONARIES.en;
  const step = 5;
  const lock = vi.fn();
  const onVisit = vi.fn();
  const date = '2097-01-02';
  const staff = {
    id: 'a',
    displayName: 'Anna',
    days: [{ date, intervals: [{ start: '00:00', end: '24:00' }] }],
  };
  const time = (value: string) => date + 'T' + value + ':00+01:00';
  const visit: Calendar['appointments'][number] = {
    id: 'visit',
    start: time('09:00'),
    end: time('09:30'),
    blockedUntil: time('09:30'),
    staff,
    service: { id: 'cut', name: 'Strzyżenie' },
    status: 'confirmed',
    date,
    time: '09:00',
    locationId: 'salon',
    source: 'manual',
    customer: null,
    priceGrosze: null,
    discountGrosze: null,
    coupons: [],
    tierDiscount: null,
    staffChosenByClient: false,
    firstVisit: true,
    durationMinutes: 30,
    bufferMinutes: 0,
    note: null,
    wishes: { mood: null, drink: null, note: null },
    holdExpiresAt: null,
    awaitingApproval: false,
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    paidAt: null,
    paymentMethod: null,
    tipGrosze: 0,
    version: 1,
    createdAt: time('00:00'),
  };
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });

  const save = vi.spyOn(api, 'reschedule').mockImplementation(() => new Promise(() => {}));
  const busy = {
    ...visit,
    id: 'busy',
    start: time('10:00'),
    time: '10:00',
    end: time('10:30'),
    blockedUntil: time('10:30'),
  };
  renderToStaticMarkup(
    createElement(CalendarGrid, {
      t,
      date,
      calendar: {
        from: date,
        to: date,
        location: {
          id: 'salon',
          name: 'Salon',
          timezone: 'Europe/Warsaw',
          currency: 'PLN',
          slotStepMinutes: step,
        },
        staff: [staff],
        timeOff: [],
        appointments: [visit, busy],
        blocks: [],
      },
      salon: {
        orgId: 'org',
        orgName: 'Org',
        locationId: 'salon',
        locationName: 'Salon',
        role: 'owner',
        currency: 'PLN',
        city: 'Warsaw',
      },
      api,
      filter: null,
      mine: null,
      targets: [{ staffId: 'a' }],
      rights: null,
      onAction: vi.fn(),
      onVisit,
      refresh: vi.fn(),
      lock,
    }),
  );
  const card = vi
    .mocked(View)
    .mock.calls.find(
      ([p]) => p.onResponderGrant && p.accessibilityLabel?.includes('09:00–09:30'),
    )![0];
  const at = (minutes: number) =>
    ({
      nativeEvent: {
        pageX: 60,
        pageY: 200 + gridScale(1, step) * minutes,
        locationX: 10,
        locationY: 10,
      },
    }) as GestureResponderEvent;
  function hold() {
    card.onResponderGrant!(at(0));
    vi.advanceTimersByTime(500);
  }
  return { card, hold, at, lock, save, onVisit, time };
}

it.each([
  [-1500, '00:00'],
  [1500, '23:30'],
] as const)(
  'keeps the entire half-hour visit within the salon day after dragging %i minutes',
  (delta, expected) => {
    const { card, hold, at, save, time, lock } = calendar();
    hold();
    card.onResponderMove!(at(30));
    card.onResponderRelease!(at(delta));
    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith(
      'org',
      'salon',
      'visit',
      1,
      time(expected),
      undefined,
      undefined,
    );
    expect(lock.mock.calls).toEqual([[true], [false]]);
  },
);

it('discards an interrupted preview and ignores the late release over a free slot', () => {
  const { card, hold, at, lock, save, onVisit } = calendar();
  hold();
  card.onResponderMove!(at(30));
  card.onResponderTerminate!(at(30));
  card.onResponderRelease!(at(30));
  expect(lock.mock.calls).toEqual([[true], [false]]);
  expect(save).not.toHaveBeenCalled();
  expect(onVisit).not.toHaveBeenCalled();
});

it('rejects a release overlapping the next visit but allows a retry ending exactly at its start', () => {
  const { card, hold, at, lock, save, time } = calendar();
  hold();
  card.onResponderMove!(at(30));
  card.onResponderRelease!(at(35));
  expect(save).not.toHaveBeenCalled();
  expect(lock.mock.calls).toEqual([[true], [false]]);
  hold();
  card.onResponderRelease!(at(30));
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0]?.[4]).toBe(time('09:30'));
});
