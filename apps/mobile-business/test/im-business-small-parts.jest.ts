import { hourOffset } from '../src/calendarLoad';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, Fragment, type ReactNode } from 'react';
import { BusinessApi, type Calendar } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import {
  CalendarNavigation,
  useCalendarJump,
  useCalendarNavigation,
} from '../src/calendarNavigation';
import {
  TillCountPlacement,
  TillSummaryFooter,
  useTillSummaryFooter,
} from '../src/screens/TillSummaryFooter';
import { MenuDetail, type DetailPage } from '../src/screens/MenuDetail';
import { TabPageContext } from '../src/tabPage';
import { ReportList, ReportRows, ShowAllLabel } from '../src/screens/ReportList';
import type { SalonChoice } from '../src/screens/SalonsScreen';

const mockButton = jest.fn<(props: { label: string; onPress: () => void }) => null>(() => null);
const mockList = jest.fn<(props: { data: readonly number[] }) => null>(() => null);
const mockRemove = jest.fn();
const mockListen = jest.fn((_event: string, _handler: () => boolean) => ({ remove: mockRemove }));
const mockOrders = jest.fn((_props: object) => null);
const mockWaitlist = jest.fn((_props: object) => null);
const mockView = jest.fn(({ children }: { children: ReactNode }) => children);
jest.mock('react-native', () => ({
  View: (props: { children: ReactNode }) => mockView(props),
  ScrollView: ({ children }: { children: ReactNode }) => children,
  FlatList: (props: { data: readonly number[] }) => mockList(props),
  BackHandler: {
    addEventListener: (event: string, handler: () => boolean) => mockListen(event, handler),
  },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
jest.mock('../src/ui', () => ({
  Button: (props: Parameters<typeof mockButton>[0]) => mockButton(props),
}));
jest.mock('../src/screens/ShopOrdersScreen', () => ({
  ShopOrdersScreen: (props: object) => mockOrders(props),
}));
jest.mock('../src/screens/StaffShopScreen', () => ({ StaffShopScreen: () => null }));
jest.mock('../src/screens/WaitlistSection', () => ({
  WaitlistSection: (props: object) => mockWaitlist(props),
}));
jest.mock('../src/screens/SalonsScreen', () => ({ salonSelectionKey: () => '0' }));
jest.mock('../src/calendarLoad', () => ({ hourOffset: jest.fn(() => 42) }));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
function render(node: ReactNode) {
  act(() => root.render(node));
}
beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(() => {
  act(() => root.unmount());
  for (const key of [
    'window',
    'IS_REACT_ACT_ENVIRONMENT',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ])
    Reflect.deleteProperty(globalThis, key);
});

const date = '2026-12-25';
const timeZone = 'Europe/Warsaw';
const salon: SalonChoice = {
  orgId: 'org',
  orgName: 'Salon',
  locationId: 'loc',
  locationName: 'Centre',
  city: 'Warsaw',
  role: 'owner',
  currency: 'PLN',
};

it('keeps the selected hour until the matching calendar loads and scrolls once below the strip', () => {
  let nav!: ReturnType<typeof useCalendarNavigation>;
  const frame = jest.fn((_run: FrameRequestCallback) => 1);
  Object.assign(globalThis, { requestAnimationFrame: frame, cancelAnimationFrame: jest.fn() });
  function Day({ calendar }: { calendar: Calendar | null }) {
    nav = useCalendarNavigation();
    useCalendarJump(calendar, date, null);
    return null;
  }
  const show = (calendar: Calendar | null) =>
    render(h(CalendarNavigation, { timeZone, children: h(Day, { calendar }) }));
  show(null);
  expect(nav.mode).toBe('week');
  expect(nav.timeZone).toBe(timeZone);
  expect(nav.jump.current).toBeNull();
  act(() => nav.open('month'));
  expect(nav.mode).toBe('month');
  const scrollTo = jest.fn();
  const content = {};
  const measureLayout = jest.fn(
    (_content: object, done: (x: number, y: number, w: number, height: number) => void) =>
      done(0, 10, 300, 25),
  );
  nav.strip.current = { measureLayout } as unknown as typeof nav.strip.current;
  nav.jump.current = {
    date,
    hour: 11,
    viewport: { current: { getInnerViewRef: () => content, scrollTo } },
  } as unknown as NonNullable<typeof nav.jump.current>;
  show({ from: '2026-12-24' } as Calendar);
  show(null);
  expect(frame).not.toHaveBeenCalled();
  show({ from: date } as Calendar);
  frame.mock.calls[0]![0](0);
  expect(measureLayout).toHaveBeenCalledWith(content, expect.any(Function));
  expect(hourOffset).toHaveBeenCalledWith({ from: date }, date, null, 11, 1);
  expect(scrollTo).toHaveBeenCalledWith({ y: 77, animated: false });
  expect(nav.jump.current).toBeNull();
  show({ from: date } as Calendar);
  expect(frame).toHaveBeenCalledTimes(1);
});

it('moves drawer controls into the matching summary and returns them when it closes', () => {
  const Control = jest.fn(() => null);
  const controls = h(Control);
  function Drawer({ choice }: { choice: SalonChoice }) {
    return h(TillCountPlacement, {
      footer: useTillSummaryFooter(choice, date),
      children: controls,
    });
  }
  const show = (summary: ReactNode, choice = salon) =>
    render(h(Fragment, null, h(Drawer, { choice }), summary));
  show(null);
  expect(Control).toHaveBeenCalled();
  for (const props of [
    { salon, date: '' },
    { salon: { ...salon }, date },
    { salon: { ...salon, role: 'staff' as const }, date },
  ]) {
    show(h(TillSummaryFooter, props), props.salon.role === 'staff' ? props.salon : salon);
    expect(mockView).not.toHaveBeenCalled();
  }
  show(h(TillSummaryFooter, { salon, date }));
  expect(mockView.mock.lastCall?.[0].children).toBe(controls);
  Control.mockClear();
  show(null);
  expect(Control).toHaveBeenCalled();
});

it('switches menu pages and releases the back handler when the tab becomes inactive', () => {
  const onBack = jest.fn();
  const t = DICTIONARIES.pl;
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const show = (page: DetailPage, active: boolean) =>
    render(
      h(
        TabPageContext.Provider,
        { value: { active, setNested: jest.fn() } },
        h(MenuDetail, {
          page,
          api,
          locale: 'pl',
          t,
          salon,
          onBack,
          date,
          today: date,
          timeZone,
          mayFindClients: true,
          reload: 0,
          onBook: jest.fn(),
        }),
      ),
    );
  show('orders', false);
  expect(mockListen).not.toHaveBeenCalled();
  expect(mockOrders).not.toHaveBeenCalled();
  show('orders', true);
  expect(mockOrders.mock.lastCall?.[0]).toMatchObject({ salon, onBack });
  expect(mockWaitlist).not.toHaveBeenCalled();
  expect(mockListen).toHaveBeenCalledWith('hardwareBackPress', expect.any(Function));
  expect(mockListen.mock.calls[0]![1]()).toBe(true);
  expect(onBack).toHaveBeenCalledTimes(1);
  show('waitlist', true);
  expect(mockWaitlist.mock.lastCall?.[0]).toMatchObject({ standalone: true, date, salon });
  expect(mockButton.mock.lastCall?.[0].label).toBe(t.shop.back);
  mockButton.mock.lastCall![0].onPress();
  expect(onBack).toHaveBeenCalledTimes(2);
  show('waitlist', false);
  expect(mockRemove).toHaveBeenCalledTimes(1);
  expect(mockWaitlist).toHaveBeenCalledTimes(1);
});

it.each(['rows', 'list'])('%s previews five report entries and expands in order', (kind) => {
  const row = jest.fn((_value: number, _index: number) => null);
  const show = (data: number[]) =>
    render(
      h(
        ShowAllLabel.Provider,
        { value: 'More' },
        kind === 'rows'
          ? h(ReportRows<number>, { rows: data, children: row })
          : h(ReportList<number>, { data, renderItem: () => null }),
      ),
    );
  function check(data: number[]) {
    if (kind === 'rows') {
      expect(row.mock.calls.map(([value, index]) => [value, index])).toEqual(
        data.map((value, index) => [value, index]),
      );
      row.mockClear();
    } else expect(mockList.mock.lastCall?.[0].data).toEqual(data);
  }
  show([]);
  check([]);
  const five = [8, 2, 7, 3, 9];
  show(five);
  check(five);
  expect(mockButton).not.toHaveBeenCalled();
  const all = [...five, 1, 6];
  show(all);
  check(five);
  expect(mockButton.mock.lastCall?.[0].label).toBe('More');
  act(() => mockButton.mock.lastCall![0].onPress());
  check(all);
  expect(mockButton).toHaveBeenCalledTimes(1);
});
