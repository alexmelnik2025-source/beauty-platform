import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { BusinessApi, type Calendar, type TimeBlock } from '../src/api';
import { CalendarNavigation } from '../src/calendarNavigation';
import { DICTIONARIES } from '../src/i18n';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { BlockScreen } from '../src/screens/BlockScreen';
import { WeekScreen } from '../src/screens/WeekScreen';

// Keep only mounted controls and text, including updates from memoized children.
type ElementProps = {
  disabled?: boolean;
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  a11yLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { selected?: boolean };
  onPress?: () => void;
};
const mockMounted = new Set<ElementProps>();
function mockElement(props: ElementProps) {
  const React = jest.requireActual<typeof import('react')>('react');
  React.useEffect(() => {
    mockMounted.add(props);
    return () => {
      mockMounted.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'ios', select: (options: { default: unknown }) => options.default },
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
  Modal: ({ children }: ElementProps) => children,
  KeyboardAvoidingView: ({ children }: ElementProps) => children,
  View: ({ children }: ElementProps) => children,
  ScrollView: ({ children }: ElementProps) => children,
  TextInput: () => null,
  Text: mockElement,
}));
jest.mock('../src/ui', () => ({
  ...jest.requireActual<object>('../src/ui'),
  Button: mockElement,
  Pressable: mockElement,
  Heading: mockElement,
  ErrorText: mockElement,
}));

const t = DICTIONARIES.pl;
const date = '2026-12-30';
const timeZone = 'Europe/Warsaw';
const salon: SalonChoice = {
  orgId: 'org',
  orgName: 'Studio',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'owner',
  currency: 'PLN',
};
let root: { render(node: ReactNode): void; unmount(): void };
let api: BusinessApi;
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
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
  api = new BusinessApi('', { get: async () => null, set: async () => {} });
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse(date + 'T09:00:00Z'));
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const render = (node: ReactNode) => act(async () => root.render(node));
function control(name: string) {
  const found = [...mockMounted].find(
    (item) => item.onPress && [item.label, item.a11yLabel, item.accessibilityLabel].includes(name),
  );
  if (!found?.onPress) throw new Error('Missing control: ' + name);
  return { ...found, press: found.onPress };
}

function week() {
  return render(
    h(CalendarNavigation, {
      timeZone,
      children: h(WeekScreen, {
        api,
        t,
        salon,
        date,
        today: date,
        locale: 'pl',
        viewport: { current: null },
        renderGrid: () => null,
        onOpenDay: jest.fn(),
        onBack: jest.fn(),
      }),
    }),
  );
}
const emptyWeek = {
  location: { timezone: timeZone, slotStepMinutes: 15 },
  staff: [],
  appointments: [],
  blocks: [],
  timeOff: [],
} as unknown as Calendar;

jest.mock('../src/screens/LoadGrid', () => ({ LoadGrid: () => null }));
jest.mock('../src/CalendarTimePicker', () => ({ CalendarTimePicker: () => null }));
jest.mock('../src/FormScrollView', () => ({
  FormScrollView: ({ children }: ElementProps) => children,
  FormGroup: ({ children }: ElementProps) => children,
  FormSection: ({ children }: ElementProps) => children,
  FormButton: mockElement,
}));

function block(targets: { staffId: string | null; name: string | null }[]) {
  return render(
    h(BlockScreen, {
      api,
      salon,
      date,
      today: date,
      t,
      locale: 'pl',
      timeZone,
      targets,
      selection: { date, staffId: 'anna', start: 600, end: 660, step: 15 },
      onSaved: jest.fn(),
      onBack: jest.fn(),
    }),
  );
}

const anna = { staffId: 'anna', name: 'Anna' };
const ola = { staffId: 'ola', name: 'Ola' };

it('requires an explicit choice when the selected specialist disappears', async () => {
  const write = jest.spyOn(api, 'addTimeBlock').mockResolvedValue({} as TimeBlock);
  jest.spyOn(api, 'timeBlocks').mockResolvedValue([]);
  await block([anna, ola]);
  await block([ola]);
  await act(async () => control(t.salon.save).press());
  expect(write).not.toHaveBeenCalled();
  expect(control(ola.name).accessibilityState?.selected).toBe(false);
  await act(async () => control(ola.name).press());
  await act(async () => {
    const save = control(t.salon.save).press;
    await Promise.all([save(), save()]);
  });
  expect(write).toHaveBeenCalledTimes(1);
  expect(write.mock.calls[0]?.[2].staffId).toBe(ola.staffId);
});

it('explains an empty target list and disables saving', async () => {
  await block([]);
  expect(control(t.salon.save).disabled).toBe(true);
  expect(
    [...mockMounted].some((item) => String(item.children).includes(t.blocks.targetUnavailable)),
  ).toBe(true);
});

it('announces both years even when VoiceOver hints are off', async () => {
  jest.spyOn(api, 'calendarRange').mockResolvedValue(emptyWeek);
  await week();
  const period = [...mockMounted].find((item) => String(item.children).includes('grudnia'));
  expect(period?.accessibilityLabel).toMatch(/2026.*2027/);
});

it('identifies the requested year when the previous grid stays after a failed week change', async () => {
  jest.spyOn(api, 'calendarRange').mockResolvedValueOnce(emptyWeek).mockRejectedValue(new Error());
  await week();
  jest.useFakeTimers();
  try {
    await act(async () => control(t.week.next).press());
    await act(async () => {
      await jest.runAllTimersAsync();
    });
    const error = [...mockMounted].find((item) => item.accessibilityRole === 'alert');
    expect(error?.children).toContain('2027');
  } finally {
    jest.useRealTimers();
  }
});

it('does not announce the remaining specialist as selected alongside the salon option', async () => {
  await block([{ staffId: null, name: null }, ola]);
  expect(control(ola.name).accessibilityState?.selected).toBe(false);
});
