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
  BackHandler: { addEventListener: jest.fn() },
  Keyboard: { dismiss: jest.fn(), addListener: () => ({ remove: jest.fn() }) },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('../src/screens/StaffProfileSection', () => ({}));

// Keep hook state between calls to the screen, running effects once on mount.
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
  useEffect: (effect: () => void) => {
    if (mounting) effect();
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
  onChange?: (value: { start: string; end: string }) => void;
  onPick?: (date: string) => void;
  value?: unknown;
  onPress?: () => void;
  error?: string;
  busy?: boolean;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
async function mount(screen: () => ReactNode) {
  slots = [];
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
const next = '2026-12-24';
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

it('shows days off for an empty week and an explicit empty override, with wrapping labels at 320 px / 200%', async () => {
  const { render } = await open(
    { workingHours: async () => ({ ...empty, overrides: [{ date: today, intervals: [] }] }) },
    'staff',
  );
  const days = render().filter((c) => c.children === s.dayOff);
  expect(days).toHaveLength(8);
  for (const day of days) expect(StyleSheet.flatten(day.style)).toMatchObject({ maxWidth: '100%' });
  expect(
    render().filter(
      (c) =>
        StyleSheet.flatten(c.style)?.justifyContent === 'space-between' &&
        StyleSheet.flatten(c.style)?.flexWrap === 'wrap',
    ),
  ).toHaveLength(8);
});

it.each(['offline', 'incomplete'])('retries only the failed hours read (%s)', async (reason) => {
  const workingHours = jest.fn<BusinessApi['workingHours']>().mockResolvedValue(empty);
  if (reason === 'offline') workingHours.mockRejectedValueOnce(new Error('offline'));
  else
    workingHours.mockResolvedValueOnce({ timezone: 'UTC', weekly: [] } as unknown as WorkingHours);
  const timeOff = jest.fn<BusinessApi['timeOff']>().mockResolvedValue([]);
  const { get, render, press } = await open({ workingHours, timeOff });
  expect(render().some((c) => c.children === t.error.network)).toBe(true);
  await press(t.day.refresh);
  expect(workingHours).toHaveBeenCalledTimes(2);
  expect(timeOff).toHaveBeenCalledTimes(1);
  expect(get(s.breakAdd).disabled).toBe(true);
  expect(render().some((c) => c.children === t.error.network)).toBe(false);
});

it('unlocks a timed-out double tap and ignores the old reply after selecting another day', async () => {
  let finish!: (hours: WorkingHours) => void;
  const pending = new Promise<WorkingHours>((resolve) => {
    finish = resolve;
  });
  const setSpecialDay = jest
    .fn<BusinessApi['setSpecialDay']>()
    .mockReturnValueOnce(pending)
    .mockResolvedValue(empty);
  const { get, render, press } = await open({ setSpecialDay });
  await press(s.absence);
  expect(
    StyleSheet.flatten(render().find((c) => c.accessibilityRole === 'tablist')!.style),
  ).toMatchObject({ flexWrap: 'wrap' });
  for (const label of [s.off, s.partDay, s.otherHours]) {
    expect(get(label).accessibilityRole).toBe('tab');
    expect(StyleSheet.flatten(get(label).style)).toMatchObject({ maxWidth: '100%' });
  }
  await press(s.otherHours);
  const calendar = () => render().find((c) => c.onPick)!;
  calendar().onPick!(today);
  const shift = { start: '10:00', end: '16:00' };
  get(s.specialHours).onChange!(shift);
  jest.useFakeTimers();
  try {
    const save = get(saveLabel(today)).onPress!;
    save();
    save();
    expect(setSpecialDay).toHaveBeenCalledTimes(1);
    expect(calendar().disabled).toBe(true);
    await jest.advanceTimersByTimeAsync(30000);
  } finally {
    jest.useRealTimers();
  }
  expect(render().some((c) => c.children === t.error.network)).toBe(true);
  expect(calendar().disabled).toBe(false);
  expect(get(s.specialHours).value).toMatchObject(shift);
  calendar().onPick!(next);
  finish({ ...empty, overrides: [{ date: today, intervals: [shift] }] });
  await settle();
  expect(calendar().from).toBe(next);
  expect(get(s.specialHours).value).toMatchObject(shift);
  await press(saveLabel(next));
  expect(setSpecialDay).toHaveBeenCalledTimes(2);
  expect(setSpecialDay).toHaveBeenLastCalledWith('o', 'l', 'a', next, [shift]);
  expect(render().some((c) => c.children === s.specialSaved)).toBe(true);
});
