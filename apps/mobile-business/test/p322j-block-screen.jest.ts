import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { ApiError, BusinessApi, type TimeBlock } from '../src/api';
import * as calendar from '../src/calendarTouch';
import { DICTIONARIES } from '../src/i18n';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { BlockScreen } from '../src/screens/BlockScreen';

// Keep only mounted controls and text, including updates from memoized children.
type ElementProps = {
  nativeID?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  onChangeText?: (value: string) => void;
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  a11yLabel?: string;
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
  View: mockElement,
  ScrollView: ({ children }: ElementProps) => children,
  TextInput: mockElement,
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

jest.mock('../src/CalendarTimePicker', () => ({ CalendarTimePicker: mockElement }));
jest.mock('../src/FormScrollView', () => ({
  FormScrollView: ({ children }: ElementProps) => children,
  FormGroup: ({ children }: ElementProps) => children,
  FormSection: ({ children }: ElementProps) => children,
  FormButton: mockElement,
}));
const selection = { date, staffId: 'anna', start: 1380, end: 1440, step: 15 };
const block: TimeBlock = {
  id: 'block',
  locationId: 'loc',
  staffId: 'anna',
  date,
  time: '23:00',
  start: '2026-12-30T22:00:00Z',
  end: '2026-12-30T23:00:00Z',
  reason: 'Break',
  version: 1,
  seriesId: null,
  deleted: false,
  updatedAt: '2026-12-29T12:00:00Z',
};
async function open(options: Partial<Parameters<typeof BlockScreen>[0]> = {}) {
  const read = jest.spyOn(api, 'timeBlocks').mockResolvedValue([]);
  const write = jest.spyOn(api, 'addTimeBlock').mockResolvedValue(block);
  const onSaved = jest.fn();
  await render(
    h(BlockScreen, {
      api,
      salon,
      t,
      date,
      today: '2026-12-29',
      locale: 'pl',
      timeZone,
      targets: [{ staffId: 'anna', name: 'Anna' }],
      onBack: jest.fn(),
      onSaved,
      ...options,
    }),
  );
  return { read, write, onSaved };
}
function field(name: string) {
  const found = [...mockMounted].find(
    (p) => p.accessibilityLabel === name && p['aria-invalid'] !== undefined,
  );
  if (!found) throw new Error('Missing field ' + name);
  return found;
}
function expectError(label: string, key: string) {
  expect(field(label)).toMatchObject({
    'aria-invalid': true,
    'aria-describedby': 'block-' + key + '-error',
  });
  expect([...mockMounted].some((p) => p.nativeID === 'block-' + key + '-error')).toBe(true);
}
const press = (label: string) =>
  act(async () => {
    await control(label).press();
  });

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'links invalid end and blank reason to their fields in %s',
  async (locale) => {
    const dict = DICTIONARIES[locale];
    const b = dict.blocks;
    const { read, write } = await open({ locale, t: dict });
    for (let i = 0; i < 5; i++) await press(b.to + ': ' + b.earlier);
    await press(b.save);
    expectError(b.to, 'end');
    expectError(b.reason, 'reason');
    await act(async () => field(b.reason).onChangeText!('  Break  '));
    expect(field(b.reason)['aria-invalid']).toBe(false);
    await press(b.to + ': ' + b.later);
    await press(b.save);
    expectError(b.to, 'end');
    expect(read).not.toHaveBeenCalled();
    await press(b.to + ': ' + b.later);
    expect(field(b.to)['aria-invalid']).toBe(false);
    await press(b.save);
    expect(write.mock.calls[0]?.[2]).toMatchObject({
      reason: 'Break',
      end: '2026-12-30T12:15:00+01:00',
    });
  },
);

it('sends one request through local midnight on two immediate taps and reuses its key after a lost reply', async () => {
  const { read, write, onSaved } = await open({ selection, timeZone: 'Asia/Kathmandu' });
  write.mockRejectedValueOnce(new TypeError('Network request failed'));
  const save = control(t.salon.save).press;
  await act(async () => {
    await Promise.all([save(), save()]);
  });
  expect(read).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledTimes(1);
  expect(onSaved).not.toHaveBeenCalled();
  expect(write.mock.calls[0]?.[2]).toMatchObject({
    start: '2026-12-30T23:00:00+05:45',
    end: '2026-12-31T00:00:00+05:45',
  });
  await press(t.salon.save);
  expect(write.mock.calls[1]).toEqual(write.mock.calls[0]);
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it('keeps the exclusive midnight when expanding an evening break to the whole day', async () => {
  const patch = jest.spyOn(calendar, 'updateCalendarBlock').mockResolvedValue(block);
  await open({ edit: block });
  await press(t.touch.wholeDay);
  await press(t.salon.save);
  expect(patch.mock.calls[0]?.[4]).toMatchObject({
    start: '2026-12-30T00:00:00+01:00',
    end: '2026-12-31T00:00:00+01:00',
  });
});

it.each(['start', 'end', ''])(
  'shows server validation (%s) beside the whole-day control when time fields are hidden',
  async (path) => {
    const { write } = await open();
    await press(t.touch.wholeDay);
    await act(async () => field(t.blocks.reason).onChangeText!('Break'));
    write.mockRejectedValueOnce(
      new ApiError(400, 'Invalid', 'VALIDATION_ERROR', [{ path, message: 'Invalid' }]),
    );
    await press(t.blocks.save);
    expectError(t.touch.wholeDay, 'wholeDay');
    expect(control(t.touch.wholeDay)).toMatchObject({
      accessibilityHint: path ? t.error.generic : t.blocks.badRange,
    });
    await press(t.touch.wholeDay);
    expect(field(t.blocks.to)['aria-invalid']).toBe(false);
    expect(field(t.blocks.from)['aria-invalid']).toBe(false);
  },
);

it('preserves the original interval after switching whole day on and off', async () => {
  const patch = jest.spyOn(calendar, 'updateCalendarBlock').mockResolvedValue(block);
  await open({ edit: block });
  await press(t.touch.wholeDay);
  await press(t.touch.wholeDay);
  await press(t.salon.save);
  const changes = patch.mock.calls[0]![4];
  expect(Date.parse(changes.start!)).toBe(Date.parse(block.start));
  expect(Date.parse(changes.end!)).toBe(Date.parse(block.end));
});

it('uses both Warsaw offsets on the 23-hour spring day', async () => {
  const day = '2027-03-28';
  const { write } = await open({ date: day, selection: { ...selection, date: day } });
  await press(t.touch.wholeDay);
  await press(t.salon.save);
  expect(write.mock.calls[0]?.[2]).toMatchObject({
    start: '2027-03-28T00:00:00+01:00',
    end: '2027-03-29T00:00:00+02:00',
  });
});
