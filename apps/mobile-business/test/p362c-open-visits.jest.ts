import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode, type ReactElement } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import { ApiError, BusinessApi, type OpenVisits } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { OpenVisitsScreen } from '../src/screens/OpenVisitsScreen';
import { useOpenVisits } from '../src/screens/useOpenVisits';

type Control = {
  children?: ReactNode;
  role?: string;
  accessibilityLabel?: string;
  accessibilityLiveRegion?: string;
  onPress?: () => void;
  refreshControl?: ReactElement<{ onRefresh(): void; refreshing: boolean }>;
  style?: ViewStyle;
  numberOfLines?: number;
};
const mounted = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' || typeof props.children === 'number'
    ? null
    : props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 1 }),
  ScrollView: MockControl,
  View: MockControl,
  Text: MockControl,
  Pressable: MockControl,
}));

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {}, innerWidth: 320, innerHeight: 640 },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const t = DICTIONARIES.ru;
const words = t.notifications.openVisits;
const empty: OpenVisits = { total: 0, days: [], visits: [] };
const date = '2026-12-31';
const visit = {
  date,
  time: '23:50',
  appointmentId: 'a',
  customerName: 'Ada',
  staffName: 'Eva',
  serviceName: 'Cut',
};
const page: OpenVisits = { total: 1, days: [{ date, count: 1 }], visits: [visit] };
const text = (value: string | number) => [...mounted].find((c) => c.children === value);
const button = (label: string) =>
  [...mounted].find((c) => c.accessibilityLabel === label && c.onPress);
const retry = () => button(`${t.retry}: ${words.title}`);
const rows = () => [...mounted].filter((c) => c.role === 'listitem');
const refresh = () => [...mounted].find((c) => c.refreshControl)!.refreshControl!.props;

function setup() {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const read = jest.spyOn(api, 'openVisits');
  const salon = {
    orgId: 'org',
    orgName: 'Org',
    locationId: 'a',
    locationName: 'A',
    city: 'Warsaw',
    currency: 'PLN',
    role: 'owner',
  } as const;
  const onDay = jest.fn();
  function Screen() {
    return createElement(OpenVisitsScreen, {
      state: useOpenVisits(api, salon),
      t,
      locale: 'ru',
      showStaff: true,
      offset: { current: 0 },
      onDay,
      onBack: () => root.render(null),
    });
  }
  return { read, onDay, mount: () => root.render(createElement(Screen)) };
}

it('announces zero only after the initial read completes and omits the day prompt', async () => {
  const { read, mount } = setup();
  const first = Promise.withResolvers<OpenVisits>();
  read.mockReturnValueOnce(first.promise);
  act(mount);
  expect(text(words.empty)).toBeUndefined();
  await act(async () => first.resolve(empty));
  expect(text(words.empty)).toMatchObject({ role: 'status', accessibilityLiveRegion: 'polite' });
  expect(text(words.hint)).toBeUndefined();
  expect(rows()).toHaveLength(0);
  expect(retry()).toBeUndefined();
});

it('keeps a summary-only day reachable beyond the 1000 visit ceiling', async () => {
  const { read, mount, onDay } = setup();
  const older = '2026-12-30';
  read.mockResolvedValueOnce({
    total: 10002,
    days: [
      { date, count: 10000 },
      { date: older, count: 2 },
    ],
    visits: Array.from({ length: 1000 }, (_, i) => ({ ...visit, appointmentId: String(i) })),
  });
  await act(mount);
  expect(rows()).toHaveLength(2);
  expect(text(10000)).toBeDefined();
  expect(button('31 декабря, Четверг, Не закрыто 10000 визитов')).toBeDefined();
  expect(retry()).toBeUndefined();
  act(() => button('30 декабря, Среда, Не закрыто 2 визита')!.onPress!());
  expect(onDay).toHaveBeenCalledWith(older);
});

it('opens yesterday by its original date just after New Year', async () => {
  jest.useFakeTimers({ now: new Date('2027-01-01T00:05:00Z') });
  const { read, mount, onDay } = setup();
  const today = '2027-01-01';
  read.mockResolvedValueOnce({
    total: 2,
    days: [...page.days, { date: today, count: 1 }],
    visits: [visit, { ...visit, date: today, time: '00:01', appointmentId: 'b' }],
  });
  await act(mount);
  expect(rows()).toHaveLength(2);
  act(() => button('31 декабря, Четверг · Eva, Не закрыт 1 визит')!.onPress!());
  expect(onDay).toHaveBeenCalledWith('2026-12-31');
});

it('preserves the last confirmed day on return when a refresh finishes after Back', async () => {
  const { read, mount } = setup();
  const late = Promise.withResolvers<OpenVisits>();
  read
    .mockResolvedValueOnce(page)
    .mockReturnValueOnce(late.promise)
    .mockReturnValueOnce(new Promise(() => {}));
  await act(mount);
  act(() => refresh().onRefresh());
  expect(refresh().refreshing).toBe(true);
  await act(() => button(`‹ ${t.notifications.title}`)!.onPress!());
  expect(read.mock.calls[1]?.[2]?.aborted).toBe(true);
  await act(async () => late.resolve(empty));
  act(mount);
  expect(text('31 декабря')).toBeDefined();
  expect(text(words.empty)).toBeUndefined();
});

it('replaces an initial failure with a selectable day after retry', async () => {
  const { read, mount, onDay } = setup();
  read.mockRejectedValueOnce(new ApiError(503, 'Unavailable')).mockResolvedValueOnce(page);
  await act(mount);
  expect(text(words.loadError)).toMatchObject({ role: 'alert' });
  expect(text(words.empty)).toBeUndefined();
  await act(async () => {
    await retry()!.onPress!();
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(text(words.loadError)).toBeUndefined();
  expect(retry()).toBeUndefined();
  act(() => button('31 декабря, Четверг · Eva, Не закрыт 1 визит')!.onPress!());
  expect(onDay).toHaveBeenCalledWith(date);
});

it('lets the long staff line wrap next to the badge at 320 px', async () => {
  const { read, mount } = setup();
  const staffName = 'Aleksandra Katarzyna Kowalska-Nowak';
  read.mockResolvedValueOnce({ ...page, visits: [{ ...visit, staffName }] });
  await act(mount);
  const details = `Четверг · ${staffName}`;
  const row = button(`31 декабря, ${details}, Не закрыт 1 визит`)!;
  const [wordsColumn, badge] = row.children as [ReactElement<Control>, ReactElement<Control>];
  expect(StyleSheet.flatten(wordsColumn.props.style)).toMatchObject({ flex: 1, minWidth: 0 });
  expect(text(details)).toBeDefined();
  expect(text(details)?.numberOfLines).toBeUndefined();
  expect(StyleSheet.flatten(badge.props.style)?.minWidth).toBeGreaterThan(0);
  expect(text(1)).toBeDefined();
});
