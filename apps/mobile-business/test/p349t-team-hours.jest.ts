import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import type { BusinessApi, WorkingHours } from '../src/api';
import { fill } from '../src/i18n';
import { pl as t } from '../src/locales/pl';
import { OfflineError } from '../src/network';
import { TeamHoursScreen } from '../src/screens/TeamHoursScreen';

type Control = {
  accessibilityLabel: string;
  accessibilityRole?: string;
  accessibilityHint?: string;
  children?: ReactNode;
  disabled?: boolean;
  value?: boolean;
  onPress: () => void;
  onValueChange?: (on: boolean) => void;
  style: (state: {
    pressed: boolean;
  }) => import('react-native').StyleProp<import('react-native').ViewStyle>;
};

const mockControls = new Map<string, Control>();
const mockTexts = new Set<ReactNode>();
function mockControl(props: Control) {
  useLayoutEffect(() => {
    mockControls.set(props.accessibilityLabel, props);
    return () => {
      mockControls.delete(props.accessibilityLabel);
    };
  });
  return props.children ?? null;
}
function mockText({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    mockTexts.add(children);
    return () => {
      mockTexts.delete(children);
    };
  });
  return null;
}
let mockPick: (time: string) => void;
jest.mock('../src/CalendarTimePicker', () => ({
  TimeWheels: ({ onChange }: { onChange: typeof mockPick }) => {
    mockPick = onChange;
    return null;
  },
}));
jest.mock('../src/screens/StaffProfileSection', () => ({ StaffProfileSection: () => null }));
jest.mock('../src/screens/StaffDragHandle', () => ({ StaffDragHandle: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('react-native', () => {
  const container = ({ children }: { children: ReactNode }) => children;
  const subscribe = () => ({ remove: jest.fn() });
  return {
    ...jest.requireActual<object>('react-native-web'),
    useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2, scale: 1 }),
    BackHandler: { addEventListener: subscribe },
    Keyboard: { dismiss: jest.fn(), addListener: subscribe },
    View: container,
    ScrollView: container,
    KeyboardAvoidingView: container,
    ActivityIndicator: () => null,
    Text: mockText,
    Pressable: mockControl,
    Switch: mockControl,
  };
});

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      HTMLIFrameElement: class {},
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const s = t.schedule;
const monday = 'poniedziałek';
const name = 'Aleksandra Kowalska-Nowak';
const empty: WorkingHours = { timezone: 'Europe/Warsaw', weekly: [], overrides: [] };
const shift = { start: '09:00', end: '17:00' };
const week = [{ weekday: 1, intervals: [shift] }];

function control(label: string) {
  const item = mockControls.get(label);
  if (!item) throw new Error('Missing control: ' + label);
  return item;
}
async function press(label: string) {
  const button = control(label);
  expect(button.disabled).toBeFalsy();
  await act(async () => {
    button.onPress();
  });
}

async function team() {
  const workingHours = jest.fn<BusinessApi['workingHours']>().mockResolvedValue(empty);
  const setWorkingHours = jest
    .fn<BusinessApi['setWorkingHours']>()
    .mockResolvedValue({ ...empty, weekly: week });
  const timeOff = jest.fn<BusinessApi['timeOff']>().mockResolvedValue([]);
  const api = {
    staff: async () =>
      ['Anna', name].map((displayName, sortOrder) => ({
        id: String(sortOrder),
        displayName,
        sortOrder,
        active: true,
      })),
    workingHours,
    setWorkingHours,
    timeOff,
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(TeamHoursScreen, {
        api,
        t,
        locale: 'pl',
        today: '2026-12-31',
        mineId: '0',
        onBack: jest.fn(),
        salon: {
          orgId: 'o',
          orgName: 'O',
          locationId: 'l',
          locationName: 'L',
          role: 'owner',
          city: '',
          currency: 'PLN',
        },
      }),
    ),
  );
  return { workingHours, setWorkingHours, timeOff };
}

it('opens a named teammate with no hours and saves their first shift only for them', async () => {
  const { workingHours, setWorkingHours } = await team();
  const member = control(name);
  expect(member.accessibilityRole).toBe('button');
  expect(StyleSheet.flatten(member.style({ pressed: false }))).toMatchObject({
    minWidth: 0,
    flex: 1,
    minHeight: 44,
  });
  await press(name);
  expect(workingHours).toHaveBeenCalledWith('o', 'l', '1');
  const days = [...mockControls.values()].filter((c) => c.onValueChange);
  expect(days).toHaveLength(7);
  expect(days.every((day) => day.value === false)).toBe(true);
  await act(async () => {
    control(monday).onValueChange!(true);
  });
  await press(s.saveWeek);
  expect(setWorkingHours).toHaveBeenCalledWith('o', 'l', '1', week);
  expect(mockTexts).toContain(s.weekSaved);
});

it('blocks a 22:00–02:00 shift and clears its accessible error when corrected', async () => {
  const { workingHours, setWorkingHours } = await team();
  workingHours.mockResolvedValue({
    ...empty,
    weekly: [{ weekday: 1, intervals: [{ start: '22:00', end: '23:00' }] }],
  });
  await press(name);
  const end = monday + ': ' + s.timeTo + ' ';
  await press(end + '23:00');
  await act(async () => mockPick('02:00'));
  await press(s.saveWeek);
  expect(setWorkingHours).not.toHaveBeenCalled();
  expect(control(end + '02:00').accessibilityHint).toBe(fill(s.badHours, { day: monday }));
  await act(async () => mockPick('23:30'));
  expect(control(end + '23:30').accessibilityHint).toBeUndefined();
  await press(s.saveWeek);
  expect(setWorkingHours).toHaveBeenCalledWith('o', 'l', '1', [
    { weekday: 1, intervals: [{ start: '22:00', end: '23:30' }] },
  ]);
});

it('withholds editing for a missing interval list and retries only hours', async () => {
  const { workingHours, timeOff } = await team();
  workingHours
    .mockResolvedValueOnce({ ...empty, weekly: [{ weekday: 1 }] } as WorkingHours)
    .mockResolvedValueOnce({ ...empty, weekly: week });
  await press(name);
  expect(mockControls.has(s.saveWeek)).toBe(false);
  expect(mockControls.has(monday)).toBe(false);
  await press(t.day.refresh);
  expect(workingHours).toHaveBeenCalledTimes(2);
  expect(timeOff).toHaveBeenCalledTimes(1);
  expect(control(monday).value).toBe(true);
  expect(mockControls.has(s.saveWeek)).toBe(false);
  await act(async () => control(monday).onValueChange!(false));
  expect(mockControls.has(s.saveWeek)).toBe(true);
});

it('keeps edits after a failed double tap and resends once after verifying the old week', async () => {
  const { workingHours, setWorkingHours } = await team();
  setWorkingHours.mockRejectedValueOnce(new OfflineError());
  await press(name);
  await act(async () => {
    control(monday).onValueChange!(true);
  });
  const save = control(s.saveWeek).onPress;
  await act(async () => {
    save();
    save();
  });
  expect(setWorkingHours).toHaveBeenCalledTimes(1);
  expect(mockTexts).toContain(t.error.network);
  expect(mockControls.has(s.saveWeek)).toBe(true);
  expect(control(monday).value).toBe(true);
  await press(s.saveWeek);
  expect(workingHours).toHaveBeenCalledTimes(2);
  expect(workingHours.mock.invocationCallOrder[1]).toBeLessThan(
    setWorkingHours.mock.invocationCallOrder[1]!,
  );
  expect(setWorkingHours.mock.calls).toEqual([
    ['o', 'l', '1', week],
    ['o', 'l', '1', week],
  ]);
  expect(mockTexts).toContain(s.weekSaved);
  expect(mockTexts).not.toContain(t.navigation.unsaved);
  expect(mockTexts).not.toContain(t.error.network);
});

it('ignores a late week after returning to the team and opening another specialist', async () => {
  const { workingHours } = await team();
  let resolve!: (hours: WorkingHours) => void;
  workingHours.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await press(name);
  await press(s.back);
  await press('Anna');
  expect(workingHours).toHaveBeenLastCalledWith('o', 'l', '0');
  expect(control(monday).value).toBe(false);
  await act(async () => resolve({ ...empty, weekly: week }));
  expect(control(monday).value).toBe(false);
});
