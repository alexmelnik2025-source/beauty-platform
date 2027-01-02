import { StyleSheet } from 'react-native';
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
  label?: string;
  style?: import('react-native').StyleProp<import('react-native').ViewStyle>;
  children?: ReactNode;
  disabled?: boolean;
  value?: unknown;
  error?: string;
  onToggle?: (on: boolean) => void;
  onChange?: (times: { start: string; end: string }) => void;
  onRemoveBreak?: (index: number) => void;
  onSave?: () => Promise<boolean>;
};

function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

const s = t.schedule;
const monday = 'poniedziałek';
const sunday = 'niedziela';
const empty: WorkingHours = { timezone: 'Europe/Warsaw', weekly: [], overrides: [] };

async function open(weekly: WorkingHours['weekly'] = []) {
  const workingHours = jest
    .fn<BusinessApi['workingHours']>()
    .mockResolvedValue({ ...empty, weekly });
  const setWorkingHours = jest
    .fn<BusinessApi['setWorkingHours']>()
    .mockImplementation(async (_org, _location, _staff, days) => ({ ...empty, weekly: days }));
  const api = { workingHours, setWorkingHours, timeOff: async () => [] } as unknown as BusinessApi;
  const props = {
    t,
    locale: 'pl',
    today: '2027-01-03',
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
  slots = [];
  mounting = true;
  function render() {
    cursor = 0;
    const tree = controls(ScheduleScreen({ ...props, api }));
    mounting = false;
    return tree;
  }
  render();
  await new Promise<void>((resolve) => setImmediate(resolve));
  const get = (label: string) => render().find((c) => c.label === label)!;
  const save = () => get(s.saveWeek).onSave!();
  return { render, get, save, workingHours, setWorkingHours };
}

it('starts the first shift on Sunday and returns to a clean empty week when switched off', async () => {
  const { render, get, setWorkingHours } = await open();
  expect(
    render()
      .filter((c) => c.onToggle)
      .map((c) => c.value),
  ).toEqual(Array(7).fill(null));
  expect(get(s.likeMonday).disabled).toBe(true);
  expect(get(s.breakAdd).disabled).toBe(true);
  get(sunday).onToggle!(true);
  expect(get(sunday).value).toEqual({ start: '09:00', end: '17:00', breaks: [] });
  expect(get(s.breakAdd).disabled).toBe(false);
  expect(get(s.likeMonday).disabled).toBe(true);
  expect(get(s.saveWeek)).toBeDefined();
  get(sunday).onToggle!(false);
  expect(get(s.saveWeek)).toBeUndefined();
  expect(get(s.breakAdd).disabled).toBe(true);
  expect(setWorkingHours).not.toHaveBeenCalled();
});

it('allows the break and absence buttons to wrap independently at 320 px and 200% font scale', async () => {
  const { render } = await open();
  const actions = render().find((c) => {
    const children = Children.toArray(c.children);
    return (
      children.length === 2 &&
      children.every(
        (wrapper, i) =>
          isValidElement<Control>(wrapper) &&
          controls(wrapper.props.children).some(
            (button) => button.label === [s.breakAdd, s.absence][i],
          ),
      )
    );
  })!;
  expect(StyleSheet.flatten(actions.style)).toMatchObject({
    flexDirection: 'row',
    flexWrap: 'wrap',
  });
  Children.forEach(actions.children, (child) => {
    if (isValidElement<Control>(child))
      expect(StyleSheet.flatten(child.props.style)).toMatchObject({ maxWidth: '100%' });
  });
});

it('blocks saving edited hours while Monday shifts overlap and keeps the edit for correction', async () => {
  const { get, save, setWorkingHours } = await open([
    {
      weekday: 1,
      intervals: [
        { start: '09:00', end: '13:00' },
        { start: '12:30', end: '17:00' },
      ],
    },
  ]);
  get(monday).onChange!({ start: '08:00', end: '18:00' });
  expect(await save()).toBe(false);
  expect(get(monday).error).toBe(fill(s.badHours, { day: monday }));
  expect(setWorkingHours).not.toHaveBeenCalled();
  get(monday).onRemoveBreak!(0);
  expect(get(monday).error).toBeUndefined();
  expect(await save()).toBe(true);
  expect(setWorkingHours).toHaveBeenCalledWith('o', 'l', 'a', [
    { weekday: 1, intervals: [{ start: '08:00', end: '18:00' }] },
  ]);
});

it('rejects a Sunday shift crossing midnight but accepts a split at the week boundary', async () => {
  const { get, save, setWorkingHours } = await open();
  get(sunday).onToggle!(true);
  get(sunday).onChange!({ start: '22:00', end: '02:00' });
  expect(await save()).toBe(false);
  expect(get(sunday).error).toBe(fill(s.badHours, { day: sunday }));
  expect(setWorkingHours).not.toHaveBeenCalled();
  const late = { start: '22:00', end: '24:00' };
  const early = { start: '00:00', end: '02:00' };
  get(sunday).onChange!(late);
  expect(get(sunday).error).toBeUndefined();
  get(monday).onToggle!(true);
  get(monday).onChange!(early);
  expect(await save()).toBe(true);
  expect(setWorkingHours).toHaveBeenCalledWith('o', 'l', 'a', [
    { weekday: 1, intervals: [early] },
    { weekday: 7, intervals: [late] },
  ]);
});

it('resends the preserved shift after a failed write only once the old week is confirmed', async () => {
  const { get, save, render, workingHours, setWorkingHours } = await open();
  setWorkingHours.mockRejectedValueOnce(new Error('offline'));
  const shift = { start: '11:15', end: '19:45' };
  get(sunday).onToggle!(true);
  get(sunday).onChange!(shift);
  expect(await save()).toBe(false);
  expect(render().some((c) => c.children === t.error.network)).toBe(true);
  expect(get(sunday).value).toMatchObject(shift);
  expect(workingHours).toHaveBeenCalledTimes(1);
  expect(await save()).toBe(true);
  expect(workingHours).toHaveBeenCalledTimes(2);
  expect(workingHours.mock.invocationCallOrder[1]).toBeLessThan(
    setWorkingHours.mock.invocationCallOrder[1]!,
  );
  const request = ['o', 'l', 'a', [{ weekday: 7, intervals: [shift] }]];
  expect(setWorkingHours.mock.calls).toEqual([request, request]);
  expect(get(s.saveWeek)).toBeUndefined();
  expect(render().some((c) => c.children === t.error.network)).toBe(false);
  expect(render().some((c) => c.children === s.weekSaved)).toBe(true);
});
