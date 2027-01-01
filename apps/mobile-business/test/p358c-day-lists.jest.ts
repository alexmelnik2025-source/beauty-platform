import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi, type Calendar, type OpenVisits, type TimeBlockList } from '../src/api';
import { openVisitDays } from '../src/screens/openVisitDays';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { useDayList } from '../src/screens/useDayList';
import { useOpenVisits, type OpenVisitsState } from '../src/screens/useOpenVisits';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const evening = '2026-12-31';
const morning = '2027-01-01';

it('splits a break at Warsaw midnight and keeps the new day pending until its own empty calendar arrives', () => {
  const blocks: TimeBlockList = [
    {
      id: 'break',
      locationId: 'salon',
      staffId: null,
      date: evening,
      time: '23:50',
      start: '2026-12-31T22:50Z',
      end: '2026-12-31T23:10Z',
      reason: null,
      seriesId: null,
      deleted: false,
      version: 1,
      updatedAt: '2026-12-31T12:00Z',
    },
  ];
  const previous = {
    from: evening,
    location: { timezone: 'Europe/Warsaw' },
    appointments: [
      {
        id: 'last',
        date: evening,
        time: '23:20',
        start: '2026-12-31T22:20Z',
        end: '2026-12-31T22:50Z',
        status: 'confirmed',
        service: { name: 'Cut' },
      },
    ],
    staff: [
      {
        id: 'staff',
        displayName: 'Ada',
        days: [evening, morning].map((date) => ({
          date,
          intervals: [{ start: '18:00', end: '23:50' }],
        })),
      },
    ],
  };
  let day!: ReturnType<typeof useDayList>;
  function Probe({ date, calendar }: { date: string; calendar: Calendar }) {
    day = useDayList(calendar, date, null, blocks, [], 'Europe/Warsaw', null);
    return null;
  }
  function select(date: string, calendar: unknown) {
    act(() => root.render(createElement(Probe, { date, calendar: calendar as Calendar })));
    return day;
  }
  expect(select(evening, previous)).toMatchObject({
    visits: [{ id: 'last' }],
    working: [{ name: 'Ada' }],
    dayBlocks: [{ start: '23:50', end: '24:00' }],
  });
  const afterMidnight = [{ id: 'break', start: '00:00', end: '00:10' }];
  expect(select(morning, previous)).toMatchObject({
    visits: null,
    working: [],
    dayBlocks: afterMidnight,
  });
  expect(select(morning, { ...previous, location: { timezone: 'UTC' } })).toMatchObject({
    visits: null,
    working: [],
    dayBlocks: afterMidnight,
  });
  expect(select(morning, { from: morning, appointments: [], staff: [] })).toMatchObject({
    visits: [],
    working: [],
    dayBlocks: afterMidnight,
  });
});

const last = {
  appointmentId: 'last',
  date: evening,
  time: '23:59',
  customerName: null,
  staffName: 'Ada',
  serviceName: 'Cut',
};
const first = { ...last, appointmentId: 'first', date: morning, time: '00:00' };
const partial: OpenVisits = {
  total: 3,
  days: [
    { date: evening, count: 2 },
    { date: morning, count: 1 },
  ],
  visits: [last],
};

function setup() {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const read = jest.spyOn(api, 'openVisits');
  const salon: SalonChoice = {
    orgId: 'org',
    orgName: 'Org',
    locationId: 'salon',
    locationName: 'Salon',
    city: 'Warsaw',
    currency: 'PLN',
    role: 'owner',
  };
  let state: OpenVisitsState;
  function Probe() {
    state = useOpenVisits(api, salon);
    return null;
  }
  return {
    read,
    mount: () => root.render(createElement(Probe)),
    state: () => state,
    grouped: () => openVisitDays(state.list),
  };
}

it('keeps both day counts on a failed expansion and retries at the expanded limit across midnight', async () => {
  const { read, mount, state, grouped } = setup();
  const failure = new Error('offline');
  const retry = Promise.withResolvers<OpenVisits>();
  read
    .mockResolvedValueOnce(partial)
    .mockRejectedValueOnce(failure)
    .mockReturnValueOnce(retry.promise);
  await act(mount);
  expect(state().more).toBeDefined();
  await act(() => state().more!());
  expect(state()).toMatchObject({ failure, loading: false });
  expect(grouped()).toEqual({
    incomplete: false,
    days: [
      { date: morning, count: 1, visits: [] },
      { date: evening, count: 2, visits: [last] },
    ],
  });
  act(() => {
    void state().load();
  });
  expect(state()).toMatchObject({ failure: null, loading: true, list: partial });
  expect(read.mock.calls.map(([, limit]) => limit)).toEqual([100, 1000, 1000]);
  // One evening visit was closed while offline. The summary no longer includes the new day.
  await act(async () =>
    retry.resolve({ total: 2, days: [{ date: evening, count: 1 }], visits: [last, first] }),
  );
  expect(state()).toMatchObject({ failure: null, loading: false, more: undefined });
  expect(grouped()).toEqual({
    incomplete: false,
    days: [
      { date: morning, count: 1, visits: [first] },
      { date: evening, count: 1, visits: [last] },
    ],
  });
});

it('ignores a late failure from before midnight after refresh leaves only the new day', async () => {
  const { read, mount, state, grouped } = setup();
  const pending = Promise.withResolvers<OpenVisits>();
  read
    .mockResolvedValueOnce(partial)
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({ total: 1, days: [{ date: morning, count: 1 }], visits: [first] });
  await act(mount);
  act(() => {
    void state().load();
  });
  await act(() => state().load());
  expect(read.mock.calls[1]?.[2]?.aborted).toBe(true);
  await act(async () => pending.reject(new Error('offline')));
  expect(state()).toMatchObject({ failure: null, loading: false, more: undefined });
  expect(grouped()).toEqual({
    incomplete: false,
    days: [{ date: morning, count: 1, visits: [first] }],
  });
});
