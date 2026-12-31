import { StyleSheet } from 'react-native';
import { dateRange } from '../src/day';
import { expect, it, jest } from '@jest/globals';
import { Children, isValidElement, type ReactNode } from 'react';
import { type BusinessApi, type WorkingHours } from '../src/api';
import { fill } from '../src/i18n';
import { pl as t } from '../src/locales/pl';
import { ScheduleScreen } from '../src/screens/ScheduleScreen';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2, scale: 1 }),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  Keyboard: { dismiss: jest.fn(), addListener: () => ({ remove: jest.fn() }) },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('../src/screens/StaffProfileSection', () => ({}));

// Keep hook state between calls to the screen, running effects once on mount.
let cleanups: (() => void)[];
let slots: unknown[], cursor: number, mounting: boolean;
function mockState(initial: unknown) {
  const index = cursor++;
  if (mounting) slots[index] = typeof initial === 'function' ? initial() : initial;
  return [
    slots[index],
    (next: unknown) => {
      slots[index] = typeof next === 'function' ? next(slots[index]) : next;
    },
  ];
}
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useState: (initial: unknown) => mockState(initial),
  useRef: (current: unknown) => mockState({ current })[0],
  useId: () => 'field',
  useEffect: (effect: () => void | (() => void)) => {
    if (!mounting) return;
    const cleanup = effect();
    if (cleanup) cleanups.push(cleanup);
  },
  useCallback: (fn: unknown) => fn,
  useContext: () => null,
  useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
}));

type Control = {
  accessibilityRole?: string;
  style?: import('react-native').StyleProp<import('react-native').ViewStyle>;
  disabled?: boolean;
  from?: string;
  label?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  onPick?: (date: string) => void;
  onPress?: () => void;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
async function mount(screen: () => ReactNode) {
  slots = [];
  cleanups = [];
  mounting = true;
  const render = () => {
    cursor = 0;
    const result = controls(screen());
    mounting = false;
    return result;
  };
  render();
  await settle();
  const get = (name: string) =>
    render().find((c) => c.label === name || c.accessibilityLabel === name)!;
  return {
    unmount: () => cleanups.forEach((cleanup) => cleanup()),
    render,
    get,
    press: async (name: string) => {
      get(name).onPress!();
      await settle();
    },
  };
}
const today = '2026-12-23';
const props = {
  t,
  locale: 'pl',
  today,
  staffId: 'a',
  salon: {
    orgId: 'o',
    orgName: 'O',
    locationId: 'l',
    locationName: 'L',
    role: 'owner',
    city: '',
    currency: 'PLN',
  },
  onBack: jest.fn<() => void>(),
} as const;
const s = t.schedule;
const empty: WorkingHours = { timezone: 'Europe/Warsaw', weekly: [], overrides: [] };

const saveLabel = (day: string) => fill(s.saveDates, { dates: dateRange(day, day, 'pl') });
function open(api: Partial<BusinessApi>, role: 'owner' | 'staff' = 'owner') {
  const client = {
    workingHours: async () => empty,
    timeOff: async () => [],
    ...api,
  } as BusinessApi;
  const salon = { ...props.salon, role };
  return mount(() => ScheduleScreen({ ...props, salon, api: client }));
}

it.each([
  { weekly: [{ intervals: [] }] },
  { overrides: [{ date: today, intervals: [{ start: '09:00' }] }] },
  { overrides: [{ date: '2026-02-30', intervals: [] }] },
  { timezone: 'Missing/Zone' },
])('retries incomplete schedules without exposing partial hours (%j)', async (partial) => {
  const workingHours = jest
    .fn<BusinessApi['workingHours']>()
    .mockResolvedValueOnce({ ...empty, ...partial } as WorkingHours)
    .mockResolvedValue(empty);
  const { render, press, get } = await open({ workingHours });
  expect(render().some((c) => c.children === t.error.network)).toBe(true);
  expect(get(s.absence)).toBeUndefined();
  await press(t.day.refresh);
  expect(get(s.absence)).toBeDefined();
});

async function selectLeave(api: Partial<BusinessApi>) {
  const screen = await open(api);
  await screen.press(s.absence);
  screen.render().find((c) => c.onPick)!.onPick!(today);
  return screen;
}

it('keeps the selected day after a broken save reply and retries with the same key', async () => {
  const off = {
    id: '1',
    start: today + 'T00:00',
    end: '2026-12-24T00:00',
    startsAt: '2026-12-22T23:00Z',
    endsAt: today + 'T23:00Z',
    note: null,
  };
  const addTimeOff = jest
    .fn<BusinessApi['addTimeOff']>()
    .mockResolvedValueOnce({ id: '1' } as typeof off)
    .mockResolvedValue(off);
  const { get, render, press } = await selectLeave({ addTimeOff });
  expect(
    StyleSheet.flatten(render().find((c) => c.accessibilityRole === 'tablist')!.style),
  ).toMatchObject({ flexWrap: 'wrap' });
  expect(get(s.off)).toMatchObject({ accessibilityLabel: s.off, accessibilityRole: 'tab' });
  expect(StyleSheet.flatten(get(s.off).style)).toMatchObject({ maxWidth: '100%' });
  const save = get(saveLabel(today)).onPress!;
  save();
  save();
  await settle();
  expect(addTimeOff).toHaveBeenCalledTimes(1);
  expect(render().some((c) => c.children === t.error.network)).toBe(true);
  expect(render().find((c) => c.onPick)?.from).toBe(today);
  await press(saveLabel(today));
  expect(addTimeOff).toHaveBeenCalledTimes(2);
  expect(addTimeOff.mock.calls[1]![4]).toEqual(expect.any(String));
  expect(addTimeOff.mock.calls[1]![4]).toBe(addTimeOff.mock.calls[0]![4]);
  expect(render().some((c) => c.children === s.added)).toBe(true);
});

it('does not post leave after unmount while checking the current list', async () => {
  let finish!: () => void;
  const timeOff = jest
    .fn<BusinessApi['timeOff']>()
    .mockResolvedValueOnce([])
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve([]);
        }),
    );
  const addTimeOff = jest.fn<BusinessApi['addTimeOff']>();
  const { press, unmount } = await selectLeave({ timeOff, addTimeOff });
  await press(saveLabel(today));
  unmount();
  finish();
  await settle();
  expect(addTimeOff).not.toHaveBeenCalled();
});

it('requires a complete absence list before posting', async () => {
  const timeOff = jest
    .fn<BusinessApi['timeOff']>()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id: 'broken' }] as Awaited<ReturnType<BusinessApi['timeOff']>>);
  const addTimeOff = jest.fn<BusinessApi['addTimeOff']>();
  const { press, render } = await selectLeave({ timeOff, addTimeOff });
  await press(saveLabel(today));
  expect(addTimeOff).not.toHaveBeenCalled();
  expect(render().some((c) => c.children === t.error.network)).toBe(true);
});
