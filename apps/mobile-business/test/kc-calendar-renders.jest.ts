import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ComponentProps, type ReactNode } from 'react';
import { BusinessApi, type Calendar } from '../src/api';
import { CalendarGrid } from '../src/CalendarGrid';
import type { CalendarGestureProps } from '../src/CalendarGesture';
import { DICTIONARIES } from '../src/i18n';

// A big salon: 15 specialists with 4 visits each.
const mockRenders: string[] = [];
const mockGestures = new Map<string, CalendarGestureProps>();
jest.mock('../src/CalendarGesture', () => ({
  CalendarGesture: (props: CalendarGestureProps) => {
    mockRenders.push(props.testID ?? props.label);
    mockGestures.set(props.testID ?? props.label, props);
    return props.children;
  },
}));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  View: ({ children }: { children?: ReactNode }) => children ?? null,
  ScrollView: ({ children }: { children?: ReactNode }) => children ?? null,
  ImageBackground: () => null,
  Text: () => null,
  Modal: () => null,
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));
jest.mock('../src/CalendarColumnHeader', () => ({ CalendarColumnHeader: () => null }));

const date = '2097-01-02';
const staff = Array.from({ length: 15 }, (_, i) => ({
  id: 's' + i,
  displayName: 'Mistrz ' + i,
  days: [{ date, intervals: [{ start: '08:00', end: '20:00' }] }],
}));
const appointments = Array.from({ length: 60 }, (_, i) => {
  const hour = String(8 + (i % 4) * 2).padStart(2, '0');
  const end = date + 'T' + hour + ':30:00+01:00';
  return {
    id: 'v' + i,
    date,
    time: hour + ':00',
    start: date + 'T' + hour + ':00:00+01:00',
    end,
    blockedUntil: end,
    staff: staff[Math.floor(i / 4)]!,
    service: { id: 'cut', name: 'Cut' + i },
    customer: { id: 'c' + i, name: 'Klient ' + i },
    status: 'confirmed',
    version: 1,
  };
});
const calendar = {
  from: date,
  to: date,
  location: { id: 'loc', timezone: 'Europe/Warsaw', slotStepMinutes: 15, currency: 'PLN' },
  staff,
  appointments,
  blocks: [],
  timeOff: [],
} as unknown as Calendar;
const t = DICTIONARIES.pl;
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  role: 'owner',
  currency: 'PLN',
  city: '',
} as const;
const targets = staff.map(({ id }) => ({ staffId: id }));
const lock = () => {};
// One name of the gesture per visit: its resize handle.
const visitsDrawn = () => mockRenders.filter((id) => id.startsWith('resize-v')).length;

let root: { render(node: ReactNode): void; unmount(): void };
// Like DayScreen: everything but the handlers stays the same between two renders.
function show(change: Partial<ComponentProps<typeof CalendarGrid>> = {}) {
  return act(async () =>
    root.render(
      createElement(CalendarGrid, {
        t,
        date,
        calendar,
        salon,
        api,
        filter: null,
        mine: null,
        targets,
        rights: null,
        lock,
        onAction: async () => {},
        onVisit: () => {},
        refresh: async () => {},
        ...change,
      }),
    ),
  );
}
beforeEach(async () => {
  jest.useFakeTimers({ now: new Date('2097-01-02T06:00:10Z') });
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
  mockRenders.length = 0;
  mockGestures.clear();
  await show();
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('leaves the cards alone when only something around the calendar changes', async () => {
  expect(visitsDrawn()).toBe(60);
  mockRenders.length = 0;
  for (let i = 0; i < 5; i++) await show();
  expect(visitsDrawn()).toBe(0);
});

it('calls the handlers of the last render, not of the first', async () => {
  const first = jest.fn();
  const last = jest.fn();
  await show({ onVisit: first });
  await show({ onVisit: last });
  await act(async () => mockGestures.get('resize-v0')!.onTap(0));
  expect(first).not.toHaveBeenCalled();
  expect(last).toHaveBeenCalledWith('v0');
});

it('draws the cards again in a new minute, when a visit can have started', async () => {
  mockRenders.length = 0;
  jest.setSystemTime(new Date('2097-01-02T07:05:00Z'));
  await show();
  expect(visitsDrawn()).toBe(60);
});

it('a dragged visit draws only the columns it touches', async () => {
  const resize = mockGestures.get('resize-v0')!;
  await act(async () => resize.onDrag(0, 20, false, 0));
  mockRenders.length = 0;
  await act(async () => mockGestures.get('resize-v0')!.onDrag(0, 60, false, 0));
  expect(visitsDrawn()).toBeGreaterThan(0);
  expect(visitsDrawn()).toBeLessThanOrEqual(4);
});

it('a held free time draws only its own column', async () => {
  const free = mockGestures.get('free-08:30')!;
  mockRenders.length = 0;
  await act(async () => free.onDrag(10, 0, false, 10));
  expect(visitsDrawn()).toBeGreaterThan(0);
  expect(visitsDrawn()).toBeLessThanOrEqual(4);
});

it('a saving change still blocks the other columns', async () => {
  let answer!: () => void;
  const reschedule = jest
    .spyOn(api, 'reschedule')
    .mockImplementation(() => new Promise((resolve) => (answer = () => resolve({} as never))));
  await act(async () => mockGestures.get('resize-v0')!.onDrag(0, 60, true, 0));
  expect(reschedule).toHaveBeenCalledTimes(1);
  await act(async () => mockGestures.get('resize-v59')!.onDrag(0, 60, true, 0));
  expect(reschedule).toHaveBeenCalledTimes(1);
  await act(async () => answer());
  await act(async () => mockGestures.get('resize-v59')!.onDrag(0, 60, true, 0));
  expect(reschedule).toHaveBeenCalledTimes(2);
});
