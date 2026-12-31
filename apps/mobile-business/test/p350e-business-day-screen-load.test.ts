import {
  act,
  Children,
  createElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Calendar } from '../src/api';
import { CalendarGrid } from '../src/CalendarGrid';
import { CalendarColumnHeader } from '../src/CalendarColumnHeader';
import { DICTIONARIES } from '../src/i18n';
import { DayScreen } from '../src/screens/DayScreen';
import { CalendarHeader } from '../src/screens/CalendarHeader';
import { Button, LoadingCards } from '../src/ui';

type Props = {
  children?: ReactNode;
  testID?: string;
  horizontal?: boolean;
  scrollEnabled?: boolean;
  style?: { width: number };
  accessibilityLabel?: string;
  items?: { id: string }[];
  date?: string;
  onDate?: (date: string) => void;
  onStaff?: (id: string | null) => void;
  label?: string;
  onPress?: () => Promise<void>;
};
let page: ReactNode;
let scroll: Props | undefined;
let retry: Props;

function find(type: unknown, node: ReactNode = page): ReactElement<Props> | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<Props>(child)) continue;
    if (child.type === type || child.props.children === type) return child;
    if (child.props.children) {
      const match = find(type, child.props.children);
      if (match) return match;
    }
  }
}

vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  View: ({ children }: Props) => children,
  Text: () => null,
  Pressable: (props: Props) => {
    retry = props;
    return null;
  },
  ScrollView: (props: Props) => {
    if (props.testID === 'calendar-columns') scroll = props;
    return null;
  },
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
}));
vi.mock('../src/CalendarNowLine', () => ({
  HourScale: () => null,
  CalendarNow: ({ children }: Props) => children,
  NowLine: () => null,
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('expo-camera', () => ({}));
vi.mock('expo-image-picker', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../src/calendarNavigation', () => ({ useCalendarJump: vi.fn() }));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual('../src/ui')),
  BusinessTabBar: () => null,
  NewVisitButton: () => null,
}));
// Mount the real grid and inspect the columns passed to the native scroller.
vi.mock('../src/BusinessTabPager', () => ({
  BusinessTabPager: ({ children }: { children: { calendar: ReactNode } }) => {
    page = children.calendar;
    scroll = undefined;
    return find(CalendarGrid) ?? find(Button) ?? null;
  },
}));
type Root = { render(node: ReactNode): void; unmount(): void };
const { createRoot } = await vi.importActual<{ createRoot(container: object): Root }>(
  'react-dom/client',
);
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-31T22:59:50Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  root = createRoot({
    nodeType: 1,
    tagName: 'DIV',
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const today = '2026-12-31';
const next = '2027-01-01';
const t = DICTIONARIES.pl;
function day(date: string, version = 'current'): Calendar {
  const staff = Array.from({ length: 15 }, (_, i) => ({
    id: 's' + i,
    displayName: 'Aleksandra Kowalska-Wiśniewska ' + i,
    days: [{ date, intervals: [{ start: '09:00', end: '18:00' }] }],
  }));
  const appointments = staff.flatMap(({ id, displayName }) =>
    [10, 11, 12, 13].map((hour) => {
      const end = date + 'T' + (hour + 1) + ':00:00+01:00';
      return {
        id: [version, date, id, hour].join('/'),
        staff: { id, displayName },
        date,
        time: hour + ':00',
        start: date + 'T' + hour + ':00:00+01:00',
        end,
        blockedUntil: end,
        status: 'confirmed',
        service: { id: 'cut', name: 'Strzyżenie' },
        customer: null,
        priceGrosze: 0,
      } as Calendar['appointments'][number];
    }),
  );
  return {
    from: date,
    to: date,
    staff,
    appointments,
    blocks: [],
    timeOff: [],
    location: {
      id: 'a',
      name: 'Salon',
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      slotStepMinutes: 15,
    },
  };
}
function setup() {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const calendar = vi.spyOn(api, 'calendar').mockImplementation(async (_, __, date) => day(date));
  vi.spyOn(api, 'staff').mockResolvedValue([]);
  vi.spyOn(api, 'me').mockRejectedValue(new Error());
  vi.spyOn(api, 'permissions').mockRejectedValue(new Error());
  vi.spyOn(api, 'report').mockRejectedValue(new Error());
  vi.spyOn(api, 'timeBlocks').mockResolvedValue([]);
  vi.spyOn(api, 'unreadNotifications').mockResolvedValue({ unread: 0 });
  const mount = () =>
    act(async () =>
      root.render(
        createElement(DayScreen, {
          api,
          t,
          locale: 'pl',
          timeZone: 'Europe/Warsaw',
          canChangeSalon: false,
          salon: {
            orgId: 'org',
            orgName: 'Org',
            locationId: 'a',
            locationName: 'Salon',
            role: 'owner',
            currency: 'PLN',
            city: '',
          },
          onChangeSalon: vi.fn(),
          onSignOut: vi.fn(),
          onLocale: vi.fn(),
        }),
      ),
    );
  return { calendar, mount };
}
const header = () => find(CalendarHeader)!.props;
const choose = (date: string) => act(async () => header().onDate!(date));
function columns() {
  expect(scroll).toMatchObject({ horizontal: true, scrollEnabled: true });
  return Children.toArray(scroll!.children).filter((child) => isValidElement<Props>(child));
}
function visitIds() {
  return columns().flatMap((column) =>
    Children.toArray(column.props.children).flatMap((child) =>
      isValidElement<Props>(child) ? (child.props.items?.map((item) => item.id) ?? []) : [],
    ),
  );
}

it('keeps 15 labelled columns scrollable at 320 px and 200% text and filters 60 visits without reloading', async () => {
  const { calendar, mount } = setup();
  await mount();
  const expected = day(today);
  expect(columns()).toHaveLength(15);
  for (const person of expected.staff) {
    const column = columns().find((c) => c.props.testID === 'calendar-column-' + person.id)!;
    expect(column.props.style!.width).toBeGreaterThanOrEqual(160);
    expect(find(CalendarColumnHeader, column.props.children)?.props).toMatchObject({
      accessibilityRole: 'button',
      accessibilityLabel: expect.stringContaining(person.displayName),
    });
  }
  const ids = expected.appointments.map((v) => v.id);
  expect(visitIds()).toEqual(ids);
  await act(async () => header().onStaff!('s14'));
  expect(visitIds()).toEqual(ids.slice(-4));
  await act(async () => header().onStaff!(null));
  expect(visitIds()).toEqual(ids);
  expect(calendar).toHaveBeenCalledTimes(1);
});

it('keeps the newest 60 visits when returning to the same date before two older requests finish', async () => {
  const { calendar, mount } = setup();
  const first = Promise.withResolvers<Calendar>();
  const second = Promise.withResolvers<Calendar>();
  const current = Promise.withResolvers<Calendar>();
  calendar
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockReturnValueOnce(current.promise);
  await mount();
  await choose(next);
  await choose(today);
  expect(calendar.mock.calls.map((call) => call[2])).toEqual([today, next, today]);
  expect(calendar.mock.calls.map((call) => call[3]?.aborted)).toEqual([true, true, false]);
  await act(async () => second.reject(new Error('late')));
  expect(find(LoadingCards)).toBeDefined();
  expect(find(Button)).toBeUndefined();
  expect(scroll).toBeUndefined();
  const fresh = day(today);
  await act(async () => current.resolve(fresh));
  expect(visitIds()).toHaveLength(60);
  await act(async () => first.resolve(day(today, 'obsolete')));
  expect(header().date).toBe(today);
  expect(visitIds()).toEqual(fresh.appointments.map((v) => v.id));
  expect(find(LoadingCards)).toBeUndefined();
});

it('clears a full grid on a date change and retries a damaged last visit only once on double tap', async () => {
  const { calendar, mount } = setup();
  await mount();
  expect(visitIds()).toHaveLength(60);
  const broken = day(next);
  Reflect.deleteProperty(broken.appointments[59]!, 'service');
  calendar.mockResolvedValueOnce(broken);
  await choose(next);
  expect(scroll).toBeUndefined();
  expect(find(t.day.empty)).toBeUndefined();
  expect(find(Button)?.props.label).toBe(t.retry);
  expect(retry).toMatchObject({ accessibilityLabel: t.retry, accessibilityRole: 'button' });
  calendar.mockResolvedValueOnce({ ...day(next), appointments: [] });
  await act(async () => {
    await Promise.all([retry.onPress!(), retry.onPress!()]);
  });
  expect(calendar.mock.calls.map((call) => call[2])).toEqual([today, next, next]);
  expect(find(t.day.empty)).toBeDefined();
  expect(visitIds()).toEqual([]);
  expect(find(Button)).toBeUndefined();
});

it('cancels the pending day and stops polling after leaving the screen', async () => {
  const { calendar, mount } = setup();
  const late = Promise.withResolvers<Calendar>();
  calendar.mockReturnValueOnce(late.promise);
  await mount();
  const signal = calendar.mock.calls[0]![3];
  expect(signal?.aborted).toBe(false);
  await act(async () => root.render(null));
  expect(signal?.aborted).toBe(true);
  await act(async () => {
    late.resolve(day(today));
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(calendar).toHaveBeenCalledTimes(1);
});
