import * as calendar from '../src/calendarTouch';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { ApiError, BusinessApi, type TimeBlock } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { BlockScreen } from '../src/screens/BlockScreen';

// Keep only mounted controls and text, including updates from memoized children.
type ElementProps = {
  value?: string;
  busy?: boolean;
  editable?: boolean;
  disabled?: boolean;
  style?: object;
  testID?: string;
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
  const remove = jest.spyOn(api, 'removeTimeBlock').mockResolvedValue(undefined);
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
  return { read, write, remove, onSaved };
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

it('retries an empty-day write when two new blocks overlap but neither matches', async () => {
  const { read, write, onSaved } = await open();
  read.mockResolvedValueOnce([]).mockResolvedValueOnce([
    { ...block, id: 'early', end: '2026-12-31T11:45:00Z' },
    { ...block, id: 'late', time: '12:15', start: '2026-12-31T11:15:00Z' },
  ]);
  write.mockRejectedValueOnce(new TypeError('Network request failed'));
  await enter('Break');
  await press(b.save);
  expect(read).toHaveBeenCalledWith('org', 'loc', date);
  expect(visible(t.error.network)).toBe(true);
  expect(onSaved).not.toHaveBeenCalled();
  await press(b.save);
  expect(read).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenCalledTimes(2);
  expect(write.mock.calls[0]?.[3]).toEqual(expect.any(String));
  expect(write.mock.calls[1]).toEqual(write.mock.calls[0]);
  expect(onSaved).toHaveBeenCalledWith(b.added);
});

it('stops a stale edit when the day is empty or only an overlapping neighbour remains', async () => {
  const { read, onSaved } = await open({ edit: block });
  const update = jest
    .spyOn(calendar, 'updateCalendarBlock')
    .mockRejectedValue(new ApiError(409, 'Changed', 'VERSION_CONFLICT'));
  read
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ ...block, id: 'other', reason: 'Meeting' }]);
  await enter('Meeting');
  await press(t.salon.save);
  expect(visible(t.error.generic)).toBe(true);
  await press(t.salon.save);
  expect(read).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenCalledTimes(1);
  expect(reason().value).toBe('Meeting');
  expect(onSaved).not.toHaveBeenCalled();
});

it('cancels removal without losing the draft, then sends one delete for two taps', async () => {
  const { remove, onSaved } = await open({ edit: block });
  await enter('Training');
  await press(t.schedule.remove);
  expect(visible(t.touch.irreversible)).toBe(true);
  await press(b.cancel);
  expect(visible(t.touch.irreversible)).toBe(false);
  expect(reason().value).toBe('Training');
  expect(remove).not.toHaveBeenCalled();
  await press(t.schedule.remove);
  let finish!: () => void;
  remove.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const confirm = control(t.schedule.yes).press;
  await act(async () => {
    void confirm();
    void confirm();
  });
  expect(remove).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledWith('org', 'loc', block.id);
  expect(control(t.schedule.yes).busy).toBe(true);
  expect(control(b.cancel).disabled).toBe(true);
  expect(control(t.salon.save).busy).toBe(true);
  expect(onSaved).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledWith(b.removed);
});

it('reports a first 404, but accepts 404 after a lost delete response', async () => {
  const { remove, onSaved } = await open({ edit: block });
  const missing = new ApiError(404, 'Missing');
  remove
    .mockRejectedValueOnce(missing)
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockRejectedValueOnce(missing);
  await press(t.schedule.remove);
  await press(t.schedule.yes);
  expect(visible(t.error.generic)).toBe(true);
  expect(onSaved).not.toHaveBeenCalled();
  await press(t.schedule.yes);
  expect(visible(t.error.network)).toBe(true);
  expect(control(t.schedule.yes).busy).toBe(false);
  expect(onSaved).not.toHaveBeenCalled();
  await press(t.schedule.yes);
  expect(visible(t.error.network)).toBe(false);
  expect(onSaved).toHaveBeenCalledWith(b.removed);
});

it('stacks labelled times and allows the edit header to wrap at 320px and 200% text', async () => {
  const name = 'Aleksandra Kowalska-Nowak';
  await open({ edit: block, targets: [{ staffId: block.staffId, name }] });
  const nodes = [...mockMounted];
  const summary = nodes.find((p) => p.testID === 'block-details');
  expect(summary?.accessibilityLabel).toContain(name);
  const remove = control(t.schedule.remove);
  expect(remove.accessibilityLabel).toBe(t.schedule.remove);
  const { StyleSheet } = jest.requireActual<typeof import('react-native')>('react-native-web');
  expect(StyleSheet.flatten(summary?.style)).toMatchObject({ maxWidth: '100%' });
  expect(StyleSheet.flatten(remove.style)).toMatchObject({ maxWidth: '100%' });
  function parentStyle(label: string) {
    const parent = nodes.find(
      (p) =>
        Array.isArray(p.children) &&
        p.children.some((child) => child?.props?.accessibilityLabel === label),
    );
    return StyleSheet.flatten(parent?.style);
  }
  expect(parentStyle(t.schedule.remove)).toMatchObject({ flexWrap: 'wrap' });
  const start = t.touch.start + ' · 12:00';
  expect(parentStyle(start)).toMatchObject({ flexDirection: 'column', alignItems: 'stretch' });
  for (const label of [start, t.touch.end + ' · 13:00']) {
    expect(control(label).disabled).toBe(false);
  }
});
