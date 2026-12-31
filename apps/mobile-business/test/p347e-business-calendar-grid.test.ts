import { createElement, type ReactNode } from 'react';
import {
  type ScrollViewProps,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Calendar } from '../src/api';
import { CalendarGrid } from '../src/CalendarGrid';
import { TimeWheels } from '../src/CalendarTimePicker';
import { DICTIONARIES } from '../src/i18n';

const scroll = vi.hoisted(() => vi.fn<(props: ScrollViewProps) => void>());
vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...web,
    useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 1.3 }),
    ScrollView: (props: ScrollViewProps) => {
      scroll(props);
      return createElement(web.ScrollView, props);
    },
  };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

beforeEach(() => {
  scroll.mockClear();
});
const t = DICTIONARIES.pl;
const first = '2097-01-02';
const next = '2097-01-03';
const staff = { id: 'a', displayName: 'Anna' };
// Both timestamps fall on the same UTC date, but the salon crosses midnight.
const overnight: Calendar['appointments'][number] = {
  id: 'overnight',
  start: first + 'T22:40:00Z',
  end: first + 'T23:20:00Z',
  blockedUntil: first + 'T23:20:00Z',
  staff,
  service: { id: 'cut', name: 'Strzyżenie' },
  status: 'confirmed',
  date: first,
  time: '23:40',
  locationId: 'salon',
  source: 'manual',
  customer: null,
  priceGrosze: null,
  discountGrosze: null,
  coupons: [],
  tierDiscount: null,
  staffChosenByClient: false,
  firstVisit: true,
  durationMinutes: 40,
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
  createdAt: first + 'T09:00:00Z',
};

function grid(
  date: string,
  intervals: { start: string; end: string }[],
  appointments: Calendar['appointments'] = [],
) {
  return renderToStaticMarkup(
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
          slotStepMinutes: 15,
        },
        staff: [{ ...staff, days: [{ date, intervals }] }],
        appointments,
        blocks: [],
        timeOff: [],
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
      api: new BusinessApi('', { get: vi.fn(), set: vi.fn() }),
      filter: null,
      mine: null,
      targets: [{ staffId: staff.id }],
      rights: null,
      onAction: vi.fn(),
      onVisit: vi.fn(),
      refresh: vi.fn(),
      lock: vi.fn(),
    }),
  );
}

it('keeps the off-duty header without any bookable time on a closed day', () => {
  const html = grid(first, []);
  expect(html).toContain('data-testid="calendar-column-a"');
  expect(html).toContain(staff.displayName);
  expect(html).toContain(t.day.offDuty);
  expect(html).not.toContain('data-testid="free-');
  expect(html).not.toContain('data-testid="calendar-visit-');
});

it('offers only complete salon steps inside an empty shift', () => {
  const html = grid(first, [{ start: '09:07', end: '10:53' }]);
  expect(html.match(/data-testid="free-[^"]+"/g)).toEqual(['data-testid="free-09:15"']);
  expect(html).toContain(t.touch.free + ' 09:15–10:45');
  expect(html).not.toContain(t.day.offDuty);
});

it.each([
  [first, '23:00', '24:00', '23:40–24:00', '23:00–23:30'],
  [next, '00:00', '01:00', '00:00–00:20', '00:30–01:00'],
])(
  'shows the local part of an overnight visit and its remaining free time on %s',
  (date, start, end, part, free) => {
    const html = grid(date, [{ start, end }], [overnight]);
    expect(html.match(/data-testid="calendar-visit-overnight"/g)).toHaveLength(1);
    expect(html).toContain(t.visit.title + ' · Strzyżenie ' + part);
    expect(html).not.toContain('data-testid="resize-overnight"');
    expect(html.match(/data-testid="free-/g)).toHaveLength(1);
    expect(html).toContain(t.touch.free + ' ' + free);
  },
);

function offset(y: number, velocity = 0) {
  return {
    nativeEvent: { contentOffset: { y }, velocity: { y: velocity } },
  } as NativeSyntheticEvent<NativeScrollEvent>;
}

it.each([5, 10, 15, 30])(
  'snaps a scrolling minute wheel to %i-minute steps with 130%% text',
  (step) => {
    const onChange = vi.fn();
    renderToStaticMarkup(
      createElement(TimeWheels, { value: '23:00', step, t, label: t.touch.start, onChange }),
    );
    const minutes = scroll.mock.calls[1]![0];
    expect(minutes.snapToInterval).toBe(58);
    minutes.onScrollEndDrag!(offset(58, 1));
    expect(onChange).not.toHaveBeenCalled();
    minutes.onMomentumScrollEnd!(offset(84));
    minutes.onScrollEndDrag!(offset(1000));
    minutes.onScrollEndDrag!(offset(-80));
    expect(onChange.mock.calls).toEqual([
      ['23:' + String(step).padStart(2, '0')],
      ['23:' + (60 - step)],
      ['23:00'],
    ]);
  },
);
