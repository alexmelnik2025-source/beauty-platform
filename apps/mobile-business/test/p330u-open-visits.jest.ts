import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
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
  const open = jest.fn();
  const props = {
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
    onBack: jest.fn(),
    offset: { current: 0 },
  } as const;
  const days = () =>
    act(() => root.render(createElement(OpenVisitsScreen, { ...props, onDay: open })));
  const day = (onQueue?: (visits: OpenVisits['visits']) => void, staff: string | null = null) => {
    controls.length = 0;
    act(() =>
      root.render(
        createElement(OpenVisitsDay, {
          ...props,
          date,
          staff,
          onStaff: open,
          onVisit: open,
          onQueue,
        }),
      ),
    );
  };
  days();
  return { open, day };
}
it('announces an empty list without a visit or pagination action', () => {
  show(empty);
  expect(controls).toContainEqual(
    expect.objectContaining({ role: 'status', children: t.notifications.openVisits.empty }),
  );
  expect(controls.some((c) => c.role === 'listitem' || c.children === t.history.more)).toBe(false);
});
it('keeps a full spoken label and opens the visit only once on a double tap', () => {
  const { open: onVisit, day } = show(page);
  day();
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

const visit = page.visits[0]!;
const many: OpenVisits = {
  total: 1003,
  days: [
    { date, count: 3 },
    { date: '2026-12-28', count: 1000 },
  ],
  visits: [
    visit,
    { ...visit, appointmentId: 'b', staffName: 'Olga' },
    { ...visit, appointmentId: 'c' },
    { ...visit, appointmentId: 'd', date: '2026-12-28' },
  ],
};
const pressable = (label: string) => controls.find((c) => c.accessibilityLabel === label);
it('lists only days and names the specialists once all visits of the day are here', () => {
  const { open } = show(many);
  const row = pressable('29 декабря, Вторник · 2 мастера, Не закрыто 3 визита');
  expect(controls.filter((c) => c.role === 'listitem')).toHaveLength(2);
  // 999 visits are missing: one of them may be a colleague's.
  expect(pressable('28 декабря, Понедельник, Не закрыто 1000 визитов')).toBeDefined();
  row?.onPress?.();
  row?.onPress?.();
  expect(open.mock.calls).toEqual([[date]]);
});
it('settles in turn only the visits of the picked specialist', () => {
  const { open, day } = show(many);
  const onQueue = jest.fn<(visits: OpenVisits['visits']) => void>();
  day(onQueue);
  expect(pressable('Все 3')).toBeDefined();
  pressable('Olga 1')?.onPress?.();
  expect(open.mock.calls).toEqual([['Olga']]);
  day(onQueue, 'Eva');
  const start = pressable('Рассчитать по очереди');
  start?.onPress?.();
  start?.onPress?.();
  expect(onQueue).toHaveBeenCalledTimes(1);
  expect(onQueue.mock.calls[0]![0].map((v) => v.appointmentId)).toEqual(['a', 'c']);
});
it('shows the whole day again when the picked specialist has nothing left', () => {
  const { day } = show(many);
  day(jest.fn(), 'Nobody');
  expect(controls.filter((c) => c.role === 'listitem')).toHaveLength(3);
});
it('offers no queue to a person who may not change visits', () => {
  const { day } = show(many);
  day();
  expect(pressable('Рассчитать по очереди')).toBeUndefined();
});
it('says how many visits of the day could not be loaded at once', () => {
  show({ ...many, days: [{ date, count: 900 }] }).day();
  expect(controls.some((c) => String(c.children).startsWith('Загружено 3 из 900.'))).toBe(true);
});
