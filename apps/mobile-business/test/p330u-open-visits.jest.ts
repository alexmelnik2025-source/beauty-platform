import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi, type OpenVisits } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { OpenVisitsScreen } from '../src/screens/OpenVisitsScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { useOpenVisits, type OpenVisitsState } from '../src/screens/useOpenVisits';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  onPress?: () => void;
  role?: string;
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
function setup() {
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
  function Probe() {
    state = useOpenVisits(api, salon);
    return null;
  }
  return { read, state: () => state, mount: () => root.render(createElement(Probe)) };
}

it('does not repopulate the cache with a late answer after leaving and returning', async () => {
  const { read, state, mount } = setup();
  const late = Promise.withResolvers<OpenVisits>();
  read
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(empty)
    .mockReturnValueOnce(new Promise(() => {}));
  await act(mount);
  act(() => root.render(null));
  expect(read.mock.calls[0]?.[2]?.aborted).toBe(true);
  await act(mount);
  await act(async () => late.resolve(page));
  act(() => root.render(null));
  act(mount);
  expect(state()).toMatchObject({ list: empty, loading: true, more: undefined });
});

it('keeps the last good page on a missing first page and accepts a confirmed empty retry', async () => {
  const { read, state, mount } = setup();
  read
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({ ...page, visits: [] })
    .mockResolvedValueOnce(empty);
  await act(mount);
  await act(() => state().load());
  expect(state()).toMatchObject({
    list: page,
    failure: expect.any(Error),
    loading: false,
    more: undefined,
  });
  await act(() => state().load());
  expect(state()).toMatchObject({ list: empty, failure: null, more: undefined });
});

const t = DICTIONARIES.ru;
function show(list: OpenVisits) {
  const onVisit = jest.fn();
  act(() =>
    root.render(
      createElement(OpenVisitsScreen, {
        state: {
          list,
          loading: false,
          failure: null,
          more: undefined,
          load: jest.fn<OpenVisitsState['load']>(),
        },
        t,
        locale: 'ru',
        showStaff: true,
        onVisit,
        onBack: jest.fn(),
        offset: { current: 0 },
      }),
    ),
  );
  return onVisit;
}
it('announces an empty list without a visit or pagination action', () => {
  show(empty);
  expect(controls).toContainEqual(
    expect.objectContaining({ role: 'status', children: t.notifications.openVisits.empty }),
  );
  expect(controls.some((c) => c.role === 'listitem' || c.children === t.history.more)).toBe(false);
});
it('keeps a full spoken label and opens the visit only once on a double tap', () => {
  const onVisit = show(page);
  const row = controls.find((c) => c.accessibilityLabel === '19:20, Ada, Cut, Eva');
  const name = controls.find((c) => c.children === 'Ada');
  expect(name).toBeDefined();
  expect(name?.numberOfLines).toBeUndefined();
  expect(name?.allowFontScaling).not.toBe(false);
  row?.onPress?.();
  row?.onPress?.();
  expect(onVisit).toHaveBeenCalledWith('a');
  expect(onVisit).toHaveBeenCalledTimes(1);
});
