import { expect, it, jest } from '@jest/globals';
import { Children, isValidElement, type ReactNode } from 'react';
import { type BusinessApi, type WorkingHours } from '../src/api';
import { fill } from '../src/i18n';
import { BreakForm, HoursRow } from '../src/screens/HoursRow';
import { addBreak } from '../src/hours';
import { pl as t } from '../src/locales/pl';
import { TeamHoursScreen } from '../src/screens/TeamHoursScreen';
import { ScheduleScreen } from '../src/screens/ScheduleScreen';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: jest.fn() },
  Keyboard: { dismiss: jest.fn(), addListener: () => ({ remove: jest.fn() }) },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('../src/screens/StaffProfileSection', () => ({}));
jest.mock('../src/screens/PermissionsScreen', () => ({}));
jest.mock('../src/screens/StaffDragHandle', () => ({}));

// Run the screen handlers with stable hook slots across renders. Only mount effects
// are needed here. Native layout and accessibility are exercised in Playwright.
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
  label?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  onChange?: (value: { start: string; end: string }) => void;
  onToggle?: (on: boolean) => void;
  value?: unknown;
  onPress?: () => void;
  /** The save bar at the bottom. */
  onSave?: () => unknown;
  error?: string;
  busy?: boolean;
  disabled?: boolean;
  message?: string;
  nativeID?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
  manageTeam?: boolean;
  staffId?: string;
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
      const item = get(name);
      (item.onPress ?? item.onSave)!();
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
const anna = { id: 'a', displayName: 'Anna', active: true, sortOrder: 0 };
const s = t.schedule;
const shift = { start: '09:00', end: '17:00' };

it('opens the selected specialist, flags only the reversed day and saves once without days off', async () => {
  const hours: WorkingHours = {
    timezone: 'UTC',
    weekly: [{ weekday: 1, intervals: [shift] }],
    overrides: [],
  };
  const setWorkingHours = jest.fn(
    async (_org: string, _loc: string, _id: string, weekly: WorkingHours['weekly']) => ({
      ...hours,
      weekly,
    }),
  );
  const api = {
    staff: async () => [anna],
    workingHours: async () => hours,
    timeOff: async () => [],
    setWorkingHours,
  } as unknown as BusinessApi;
  const team = await mount(() => TeamHoursScreen({ ...props, api }));
  await team.press('Anna');
  const profile = team.render().find((c) => c.manageTeam)!;
  expect(profile.staffId).toBe(anna.id);
  const { get, press } = await mount(() =>
    ScheduleScreen({ ...props, api, manageTeam: true, staffId: profile.staffId! }),
  );
  const monday = 'poniedziałek';
  const tuesday = 'wtorek';
  get(tuesday).onToggle!(true);
  get(monday).onChange!({ ...shift, end: '08:00' });
  await press(s.saveWeek);
  expect(setWorkingHours).not.toHaveBeenCalled();
  expect(get(monday).error).toBe(fill(s.badHours, { day: monday }));
  expect(get(tuesday).error).toBeUndefined();
  get(monday).onToggle!(false);
  expect(get(monday).value).toBeNull();
  expect(get(monday).error).toBeUndefined();
  const save = get(s.saveWeek).onSave!;
  save();
  save();
  await settle();
  expect(setWorkingHours).toHaveBeenCalledTimes(1);
  expect(setWorkingHours).toHaveBeenCalledWith('o', 'l', anna.id, [
    { weekday: 2, intervals: [shift] },
  ]);
  // Saved: nothing is left to save, so the button is gone.
  expect(get(s.saveWeek)).toBeUndefined();
});

const monday = { weekday: 1, name: 'poniedziałek' };
const tuesday = { weekday: 2, name: 'wtorek' };
it('submits only visible working days when the week changes under the open break form', async () => {
  let days = [monday, tuesday];
  const onAdd = jest.fn(() => null);
  const { press } = await mount(() =>
    BreakForm({ t, days, disabled: false, onAdd, onCancel: jest.fn() }),
  );
  days = [tuesday];
  await press(s.breakSave);
  expect(onAdd).toHaveBeenCalledWith({ start: '13:00', end: '14:00' }, [2]);
});

it('disables adding a break when the only selected day becomes a day off', async () => {
  let days = [monday, tuesday];
  const { get, press } = await mount(() =>
    BreakForm({ t, days, disabled: false, onAdd: jest.fn(() => null), onCancel: jest.fn() }),
  );
  await press(s.break + ': ' + tuesday.name);
  days = [tuesday];
  expect(get(s.breakSave).disabled).toBe(true);
});

it('links an outside break error to the time controls and clears it on edit', async () => {
  const { get, press } = await mount(() =>
    BreakForm({
      t,
      days: [monday],
      disabled: false,
      onCancel: jest.fn(),
      onAdd: (pause) => (addBreak('09:00–12:00', pause) === null ? monday.name : null),
    }),
  );
  await press(s.breakSave);
  const error = get(s.break).error;
  expect(error).toBe(fill(s.badBreak, { day: monday.name }));
  get(s.break).onChange!({ start: '10:00', end: '11:00' });
  expect(get(s.break).error).toBeUndefined();
  const row = await mount(() =>
    HoursRow({
      t,
      label: s.break,
      value: { start: '13:00', end: '14:00' },
      disabled: false,
      error,
      onChange: jest.fn(),
    }),
  );
  const message = row.render().find((c) => c.message === error)!;
  expect(message.nativeID).toBeTruthy();
  for (const time of [s.timeFrom + ' 13:00', s.timeTo + ' 14:00']) {
    expect(row.get(s.break + ': ' + time)).toMatchObject({
      'aria-invalid': true,
      'aria-describedby': message.nativeID,
    });
  }
});
