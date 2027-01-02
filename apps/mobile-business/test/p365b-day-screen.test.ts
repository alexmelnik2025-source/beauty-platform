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
import { CalendarNavigation } from '../src/calendarNavigation';
import { DICTIONARIES } from '../src/i18n';
import { DayScreen } from '../src/screens/DayScreen';
import { CalendarHeader } from '../src/screens/CalendarHeader';
import { Button, ErrorText, LoadingCards } from '../src/ui';

type Props = {
  children?: ReactNode;
  testID?: string;
  date?: string;
  label?: string;
  busy?: boolean;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  style?: { minHeight?: number };
  onLayout?: (e: { nativeEvent: { layout: { height: number } } }) => void;
  onPress?: () => void;
};
let page: ReactNode;
const controls = new Map<string, Props>();
function find(type: unknown, node: ReactNode = page): ReactElement<Props> | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<Props>(child)) continue;
    if (child.type === type || child.props.children === type || child.props.testID === type)
      return child;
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
  ScrollView: () => null,
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
}));
vi.mock('../src/screens/ClientFiltersSheet', () => ({
  ClientFiltersSheet: ({ children }: Props) => children,
}));
vi.mock('../src/screens/WeekStrip', () => ({ WeekStrip: () => null }));
vi.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => true }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('expo-camera', () => ({}));
vi.mock('expo-image-picker', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual('../src/ui')),
  BusinessTabBar: () => null,
  Button: () => null,
  NewVisitButton: () => null,
  Pressable: (props: Props) => {
    if (props.testID) controls.set(props.testID, props);
    return null;
  },
}));
// Keep the real date picker mounted even while DayScreen replaces its content.
vi.mock('../src/BusinessTabPager', () => ({
  BusinessTabPager: ({ children }: { children: { calendar: ReactNode } }) => {
    page = children.calendar;
    return find(CalendarHeader);
  },
}));
type Root = { render(node: ReactNode): void; unmount(): void };
const { createRoot } = await vi.importActual<{ createRoot(container: object): Root }>(
  'react-dom/client',
);
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  controls.clear();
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
function empty(date: string): Calendar {
  return {
    from: date,
    to: date,
    staff: [],
    appointments: [],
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
  const calendar = vi.spyOn(api, 'calendar').mockImplementation(async (_, __, date) => empty(date));
  vi.spyOn(api, 'staff').mockResolvedValue([]);
  vi.spyOn(api, 'me').mockRejectedValue(new Error());
  vi.spyOn(api, 'permissions').mockRejectedValue(new Error());
  vi.spyOn(api, 'report').mockRejectedValue(new Error());
  vi.spyOn(api, 'timeBlocks').mockResolvedValue([]);
  vi.spyOn(api, 'unreadNotifications').mockResolvedValue({ unread: 0 });
  const mount = () =>
    act(async () =>
      root.render(
        createElement(CalendarNavigation, {
          timeZone: 'Europe/Warsaw',
          children: createElement(DayScreen, {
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
        }),
      ),
    );
  return { calendar, mount };
}
async function choose(date: string) {
  if (!controls.has('calendar-month-open'))
    await act(async () => controls.get('calendar-date')!.onPress!());
  await act(async () => controls.get('calendar-month-open')!.onPress!());
  const row = controls.get('pick-' + date)!;
  expect(row.accessibilityRole).toBe('button');
  expect(row.style?.minHeight).toBeGreaterThanOrEqual(44);
  expect(Children.only(row.children as ReactElement<Props>).props.children).toBe(
    row.accessibilityLabel,
  );
  await act(async () => row.onPress!());
  expect(find(CalendarHeader)?.props.date).toBe(date);
}
function expectEmpty() {
  expect(find(t.day.empty)).toBeDefined();
  expect(find(t.day.empty)?.props).not.toHaveProperty('numberOfLines');
  expect(find(CalendarGrid)).toBeUndefined();
  expect(find(LoadingCards)).toBeUndefined();
  expect(find(ErrorText)).toBeUndefined();
  expect(find(Button)).toBeUndefined();
}
it('keeps the measured empty day height during navigation and ignores a late failure after a second switch', async () => {
  const { calendar, mount } = setup();
  await mount();
  expectEmpty();
  find('calendar-day')!.props.onLayout!({ nativeEvent: { layout: { height: 124 } } });
  const late = Promise.withResolvers<Calendar>();
  calendar.mockReturnValueOnce(late.promise);
  await choose(next);
  expect(find('calendar-day')?.props.style?.minHeight).toBe(124);
  expect(find(LoadingCards)?.props.label).toBe(t.loading);
  expect(find(t.day.empty)).toBeUndefined();
  await choose('2027-01-02');
  expect(calendar.mock.calls[1]![3]?.aborted).toBe(true);
  expectEmpty();
  await act(async () => late.reject(new Error('late')));
  expect(find('calendar-day')?.props.style?.minHeight).toBeUndefined();
  expect(find(CalendarHeader)?.props.date).toBe('2027-01-02');
  expectEmpty();
});

it('retries the selected date after a server failure and replaces the error with an empty day', async () => {
  const { calendar, mount } = setup();
  await mount();
  calendar.mockRejectedValueOnce(new Error('failed'));
  await choose(next);
  expect(find(ErrorText)?.props.children).toBe(t.error.network);
  expect(find(t.day.empty)).toBeUndefined();
  expect(find(LoadingCards)).toBeUndefined();
  expect(find(Button)?.props).toMatchObject({ label: t.retry, busy: false });
  await act(async () => find(Button)!.props.onPress!());
  expect(calendar.mock.calls.map((call) => call[2])).toEqual([today, next, next]);
  expectEmpty();
});

it('leaves a pending retry via the large-text date list and ignores its late staff grid', async () => {
  const { calendar, mount } = setup();
  calendar.mockRejectedValueOnce(new Error('failed'));
  await mount();
  const retry = Promise.withResolvers<Calendar>();
  calendar.mockReturnValueOnce(retry.promise);
  await act(async () => {
    find(Button)!.props.onPress!();
  });
  expect(find(Button)?.props.busy).toBe(true);
  const current = Promise.withResolvers<Calendar>();
  calendar.mockReturnValueOnce(current.promise);
  await choose(next);
  expect(calendar.mock.calls.map((call) => call[2])).toEqual([today, today, next]);
  expect(calendar.mock.calls[1]![3]?.aborted).toBe(true);
  expect(find(ErrorText)).toBeUndefined();
  expect(find(Button)).toBeUndefined();
  expect(find(LoadingCards)).toBeDefined();
  await act(async () => current.resolve(empty(next)));
  expectEmpty();
  await act(async () =>
    retry.resolve({
      ...empty(today),
      staff: [{ id: 's', displayName: 'Anna', days: [{ date: today, intervals: [] }] }],
    }),
  );
  expect(find(CalendarHeader)?.props.date).toBe(next);
  expectEmpty();
});
