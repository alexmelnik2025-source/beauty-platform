import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { BusinessApi, type OpenVisits } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { OpenVisitsDay } from '../src/screens/OpenVisitsDay';
import { OpenVisitsScreen } from '../src/screens/OpenVisitsScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { useOpenVisits, type OpenVisitsState } from '../src/screens/useOpenVisits';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  onPress?: () => void;
  role?: string;
  style?: (state: { pressed: boolean }) => StyleProp<ViewStyle>;
  numberOfLines?: number;
  allowFontScaling?: boolean;
};
const controls: Control[] = [];
function MockText(props: Control) {
  controls.push(props);
  return null;
}
function MockView(props: Control) {
  controls.push(props);
  return props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  ScrollView: MockView,
  View: MockView,
  Text: MockText,
  Pressable: MockView,
}));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {}, innerWidth: 320, innerHeight: 640 },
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
  controls.length = 0;
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const date = '2026-12-29';
const empty: OpenVisits = { total: 0, days: [], visits: [] };
const page: OpenVisits = {
  total: 1,
  days: [{ date, count: 1 }],
  visits: [
    {
      date,
      time: '19:20',
      appointmentId: 'a',
      customerName: 'Ada',
      staffName: 'Eva',
      serviceName: 'Cut',
    },
  ],
};
function setup(opened = false) {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const read = jest.spyOn(api, 'openVisits');
  const salon: SalonChoice = {
    orgId: 'org',
    orgName: 'Org',
    locationId: 'a',
    locationName: 'A',
    city: 'Warsaw',
    currency: 'PLN',
    role: 'owner',
  };
  let state: OpenVisitsState;
  const onVisit = jest.fn();
  function Probe() {
    state = useOpenVisits(api, salon);
    controls.length = 0;
    const common = {
      state,
      t,
      locale: 'ru',
      showStaff: true,
      offset: { current: 0 },
      onBack: jest.fn(),
    } as const;
    return opened
      ? createElement(OpenVisitsDay, { ...common, date, staff: null, onStaff: jest.fn(), onVisit })
      : createElement(OpenVisitsScreen, { ...common, onDay: jest.fn() });
  }
  return { onVisit, read, state: () => state, mount: () => root.render(createElement(Probe)) };
}

const t = DICTIONARIES.ru;
const visit = page.visits[0]!;
const retry = () =>
  controls.find((c) => c.accessibilityLabel === `${t.retry}: ${t.notifications.openVisits.title}`);

it('keeps the previous page when no row is usable and retries once to a confirmed empty list', async () => {
  const { read, state, mount } = setup();
  read
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({ ...page, visits: [{ ...visit, appointmentId: ' ' }] })
    .mockResolvedValueOnce(empty);
  await act(mount);
  await act(() => state().load());
  expect(state()).toMatchObject({ list: page, failure: expect.any(Error) });
  const button = retry();
  expect(button).toBeDefined();
  await act(async () => {
    button?.onPress?.();
    button?.onPress?.();
  });
  expect(read).toHaveBeenCalledTimes(3);
  expect(state()).toMatchObject({ list: empty, failure: null, loading: false });
  expect(controls).toContainEqual(
    expect.objectContaining({ role: 'status', children: t.notifications.openVisits.empty }),
  );
});

it('keeps valid rows and offers retry for a missing time without reading invalid counts', async () => {
  const { read, mount } = setup(true);
  read.mockResolvedValueOnce({
    total: 2,
    days: [{ date, count: -1 }],
    visits: [visit, { ...visit, appointmentId: 'b', time: '' }],
  });
  await act(mount);
  expect(controls.filter((c) => c.role === 'listitem')).toHaveLength(1);
  expect(
    controls.find((c) => typeof c.children === 'string' && c.children.includes('-1')),
  ).toBeUndefined();
  expect(retry()).toBeDefined();
});

it('ignores a retry that finishes after leaving the screen', async () => {
  const { read, mount, state } = setup();
  const late = Promise.withResolvers<OpenVisits>();
  read
    .mockRejectedValueOnce(new Error())
    .mockReturnValueOnce(late.promise)
    .mockReturnValueOnce(new Promise(() => {}));
  await act(mount);
  act(() => {
    retry()?.onPress?.();
  });
  act(() => root.render(null));
  expect(read.mock.calls[1]?.[2]?.aborted).toBe(true);
  await act(async () => late.resolve(page));
  act(mount);
  expect(state().list).toBeNull();
});

it('stacks time and details at 320 px with 200% text and keeps one labelled action', async () => {
  const { read, mount, onVisit } = setup(true);
  const customerName = 'Aleksandra Kowalska-Nowak';
  read.mockResolvedValueOnce({ ...page, visits: [{ ...visit, customerName }] });
  await act(mount);
  const name = controls.find((c) => c.children === customerName);
  expect(name).toBeDefined();
  expect(name?.numberOfLines).toBeUndefined();
  expect(name?.allowFontScaling).not.toBe(false);
  const row = controls.find((c) => c.accessibilityLabel === `19:20, ${customerName}, Cut, Eva`);
  expect(StyleSheet.flatten(row?.style?.({ pressed: false }))).toMatchObject({
    flexDirection: 'column',
  });
  row?.onPress?.();
  row?.onPress?.();
  expect(onVisit).toHaveBeenCalledTimes(1);
  expect(onVisit).toHaveBeenCalledWith('a');
});
