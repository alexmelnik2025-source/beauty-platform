import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { ApiError, BusinessApi, type TimeBlock } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { BlockScreen } from '../src/screens/BlockScreen';

// Keep only mounted controls and text, including updates from memoized children.
type ElementProps = {
  value?: string;
  busy?: boolean;
  editable?: boolean;
  accessibilityHint?: string;
  'aria-label'?: string;
  role?: string;
  'aria-invalid'?: boolean;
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
const date = '2026-12-31';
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
const selection = { date, staffId: 'anna', start: 1410, end: 1440, step: 15 };
const block: TimeBlock = {
  id: 'block',
  locationId: 'loc',
  staffId: 'anna',
  date,
  time: '12:00',
  start: '2026-12-31T11:00:00Z',
  end: '2026-12-31T12:00:00Z',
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
const b = t.blocks;
const press = (label: string) =>
  act(async () => {
    await control(label).press();
  });
function reason() {
  const input = [...mockMounted].find((p) => p.onChangeText);
  if (!input?.onChangeText) throw new Error('Missing reason field');
  return { ...input, change: input.onChangeText };
}
const enter = (value: string) => act(async () => reason().change(value));
const visible = (text: string) => [...mockMounted].some((p) => p.children === text);
const conflict = (count?: number) =>
  new ApiError(409, 'Conflict', 'APPOINTMENTS_IN_THE_WAY', [], count);

it('rejects whitespace alone for an otherwise valid interval and clears the hint on correction', async () => {
  const { read, write, onSaved } = await open();
  await enter('  \t ');
  await press(b.save);
  expect(reason()).toMatchObject({
    accessibilityLabel: b.reason,
    accessibilityHint: b.reasonRequired,
    'aria-invalid': true,
  });
  expect(read).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
  await enter(' Break ');
  expect(reason().accessibilityHint).toBeUndefined();
  await press(b.save);
  expect(write.mock.calls[0]?.[2].reason).toBe('Break');
});

it('extends a calendar selection into January without requiring a reason', async () => {
  const { write, onSaved } = await open({ selection });
  await press('2 ' + t.touch.hourUnit);
  expect(control(t.touch.start + ' · 23:30').press).toBeDefined();
  expect(control(t.touch.end + ' · 01:30').press).toBeDefined();
  await press(t.salon.save);
  expect(write.mock.calls[0]?.[2]).toEqual({
    staffId: 'anna',
    reason: '',
    start: '2026-12-31T23:30:00+01:00',
    end: '2027-01-01T01:30:00+01:00',
  });
  expect(onSaved).toHaveBeenCalledWith(t.touch.saved);
});

it('returns from a warning with a hidden visit count without granting consent', async () => {
  const { write, onSaved } = await open();
  write.mockRejectedValueOnce(conflict()).mockRejectedValueOnce(conflict(1));
  await enter('Break');
  await press(b.save);
  expect([...mockMounted]).toContainEqual(
    expect.objectContaining({ role: 'alertdialog', 'aria-label': b.visitsTitle }),
  );
  expect(visible(b.visitsTextUnknown)).toBe(true);
  await press(b.goBack);
  expect(visible(b.visitsTitle)).toBe(false);
  expect(write).toHaveBeenCalledTimes(1);
  expect(reason().value).toBe('Break');
  await press(b.save);
  expect(write.mock.calls[1]?.[2]).not.toHaveProperty('allowAppointments');
  expect(visible(fill(b.visitsText, { count: '1' }))).toBe(true);
  expect(onSaved).not.toHaveBeenCalled();
});

it('accepts a double confirmation once and asks again after a failed write and a change', async () => {
  const { read, write, onSaved } = await open();
  write
    .mockRejectedValueOnce(conflict(1))
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockRejectedValueOnce(conflict(1));
  await enter('Break');
  await press(b.save);
  expect(write.mock.calls[0]?.[2]).not.toHaveProperty('allowAppointments');
  const confirm = control(b.blockAnyway).press;
  await act(async () => {
    confirm();
    confirm();
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenCalledTimes(2);
  expect(write.mock.calls[1]?.[2]).toEqual({
    ...write.mock.calls[0]?.[2],
    allowAppointments: true,
  });
  expect(onSaved).not.toHaveBeenCalled();
  await enter('Meeting');
  await press(b.save);
  expect(write.mock.calls[2]?.[2]).not.toHaveProperty('allowAppointments');
  await press(b.blockAnyway);
  expect(write.mock.calls[3]?.[2]).toMatchObject({ reason: 'Meeting', allowAppointments: true });
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it('recognizes a committed block on retry after a lost reply without writing twice', async () => {
  const { read, write, onSaved } = await open();
  read.mockResolvedValueOnce([]).mockResolvedValueOnce([block]);
  write.mockRejectedValueOnce(new TypeError('Network request failed'));
  await enter('Break');
  await press(b.save);
  expect(onSaved).not.toHaveBeenCalled();
  expect(visible(t.error.network)).toBe(true);
  expect(reason()).toMatchObject({ value: 'Break', editable: true });
  expect(control(b.save).busy).toBe(false);
  await press(b.save);
  expect(read).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledWith(b.added);
});

it('keeps the calendar sheet open until the pending save finishes', async () => {
  const onBack = jest.fn();
  const { write, onSaved } = await open({ selection, onBack });
  let finish!: (value: TimeBlock) => void;
  write.mockReturnValueOnce(
    new Promise<TimeBlock>((resolve) => {
      finish = resolve;
    }),
  );
  const close = control(t.visit.close).press;
  await act(async () => {
    void control(t.salon.save).press();
  });
  expect(write).toHaveBeenCalledTimes(1);
  expect(control(t.salon.save).busy).toBe(true);
  expect(reason().editable).toBe(false);
  await act(async () => {
    close();
  });
  expect(onBack).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
  await act(async () => finish(block));
  expect(onSaved).toHaveBeenCalledTimes(1);
});
