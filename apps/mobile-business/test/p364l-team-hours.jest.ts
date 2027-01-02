import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  Children,
  isValidElement,
  act,
  createElement,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { StyleSheet } from 'react-native';
import type { BusinessApi, WorkingHours } from '../src/api';
import { fill } from '../src/i18n';
import { pl as t } from '../src/locales/pl';
import { OfflineError } from '../src/network';
import { TeamHoursScreen } from '../src/screens/TeamHoursScreen';

type Control = {
  accessibilityLabel: string;
  'aria-invalid'?: boolean;
  accessibilityHint?: string;
  children?: ReactNode;
  disabled?: boolean;
  value?: boolean;
  onPress: () => void;
  onValueChange?: (on: boolean) => void;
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
type Box = {
  children?: ReactNode;
  style?: import('react-native').ViewStyle;
  role?: string;
  accessibilityLabel?: string;
};
const mockGroups = new Map<string, Box>();
function mockView(props: Box) {
  useLayoutEffect(() => {
    const label = props.accessibilityLabel;
    if (props.role !== 'group' || !label) return;
    mockGroups.set(label, props);
    return () => {
      mockGroups.delete(label);
    };
  });
  return props.children;
}
function boxes(box: Box) {
  return Children.toArray(box.children).flatMap((child) =>
    isValidElement<Box>(child) ? [child.props] : [],
  );
}
const mockPickers = new Map<string, (time: string) => void>();
jest.mock('../src/CalendarTimePicker', () => ({
  TimeWheels: function MockPicker({
    label,
    onChange,
  }: {
    label: string;
    onChange: (time: string) => void;
  }) {
    useLayoutEffect(() => {
      mockPickers.set(label, onChange);
      return () => {
        mockPickers.delete(label);
      };
    });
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
    View: mockView,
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
const sunday = 'niedziela';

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

function day(weekday: number, start: string, end: string) {
  return { weekday, intervals: [{ start, end }] };
}

async function open(weekly: WorkingHours['weekly']) {
  const workingHours = jest
    .fn<BusinessApi['workingHours']>()
    .mockResolvedValue({ ...empty, weekly });
  const setWorkingHours = jest
    .fn<BusinessApi['setWorkingHours']>()
    .mockImplementation(async (_org, _location, _staff, days) => ({ ...empty, weekly: days }));
  const api = {
    staff: async () => [{ id: 'guest', displayName: name, active: true, sortOrder: 1 }],
    workingHours,
    setWorkingHours,
    timeOff: async () => [],
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(TeamHoursScreen, {
        api,
        t,
        locale: 'pl',
        today: '2027-01-02',
        mineId: 'owner',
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
  await press(name);
  return { workingHours, setWorkingHours };
}

async function changeEnd(label: string, from: string, to: string) {
  const picker = label + ': ' + s.timeTo;
  await press(picker + ' ' + from);
  await act(async () => mockPickers.get(picker)!(to));
}

it('drops a reversed shift and its error when Sunday becomes a day off, preserving Monday', async () => {
  const first = day(1, '08:00', '16:00');
  const { setWorkingHours } = await open([first, day(7, '10:00', '15:00')]);
  await changeEnd(sunday, '15:00', '09:55');
  await press(s.saveWeek);
  expect(setWorkingHours).not.toHaveBeenCalled();
  const invalid = sunday + ': ' + s.timeTo + ' 09:55';
  const error = fill(s.badHours, { day: sunday });
  expect(control(invalid).accessibilityHint).toBe(error);
  expect(control(monday + ': ' + s.timeTo + ' 16:00')['aria-invalid']).toBe(false);
  await act(async () => control(sunday).onValueChange!(false));
  expect(mockControls.has(invalid)).toBe(false);
  expect(mockTexts).not.toContain(error);
  expect(control(sunday).value).toBe(false);
  await press(s.saveWeek);
  expect(setWorkingHours.mock.calls).toEqual([['o', 'l', 'guest', [first]]]);
  expect(mockTexts).toContain(s.weekSaved);
});

it('allows a night shift across the week boundary only as two days, with wrapping at 320px / 200%', async () => {
  const { setWorkingHours } = await open([day(1, '00:00', '01:00'), day(7, '21:00', '23:00')]);
  await changeEnd(sunday, '23:00', '03:00');
  await press(s.saveWeek);
  expect(setWorkingHours).not.toHaveBeenCalled();
  expect(control(sunday + ': ' + s.timeTo + ' 03:00')['aria-invalid']).toBe(true);
  const [row] = boxes(mockGroups.get(sunday)!);
  const [label, controls] = boxes(row!);
  const [times] = boxes(controls!);
  expect(StyleSheet.flatten(label!.style)).toMatchObject({ flexShrink: 1, maxWidth: '100%' });
  for (const box of [row, controls, times]) {
    expect(StyleSheet.flatten(box!.style)).toMatchObject({ flexWrap: 'wrap' });
  }
  await act(async () => mockPickers.get(sunday + ': ' + s.timeTo)!('24:00'));
  await changeEnd(monday, '01:00', '03:00');
  await press(s.saveWeek);
  expect(setWorkingHours.mock.calls).toEqual([
    ['o', 'l', 'guest', [day(1, '00:00', '03:00'), day(7, '21:00', '24:00')]],
  ]);
  expect(mockTexts).toContain(s.weekSaved);
});

it('keeps the last day off through failed verification and confirms an empty week without a second write', async () => {
  const { workingHours, setWorkingHours } = await open([day(7, '10:00', '17:00')]);
  await act(async () => control(sunday).onValueChange!(false));
  setWorkingHours.mockRejectedValueOnce(new OfflineError());
  workingHours.mockRejectedValueOnce(new OfflineError()).mockResolvedValueOnce(empty);
  await press(s.saveWeek);
  expect(setWorkingHours.mock.calls).toEqual([['o', 'l', 'guest', []]]);
  expect(mockTexts).toContain(t.error.network);
  await press(s.saveWeek);
  expect(workingHours).toHaveBeenCalledTimes(2);
  expect(mockTexts).toContain(t.error.network);
  expect(mockTexts).not.toContain(s.weekSaved);
  expect(control(sunday).value).toBe(false);
  await press(s.saveWeek);
  expect(workingHours).toHaveBeenCalledTimes(3);
  expect(workingHours).toHaveBeenLastCalledWith('o', 'l', 'guest');
  expect(setWorkingHours).toHaveBeenCalledTimes(1);
  expect(mockTexts).toContain(s.weekSaved);
  expect(mockTexts).not.toContain(t.error.network);
  expect(mockControls.has(s.saveWeek)).toBe(false);
});
