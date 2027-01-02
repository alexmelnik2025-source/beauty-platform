import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type TimeBlock } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { BlockScreen } from '../src/screens/BlockScreen';

type Control = {
  children?: ReactNode;
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  testID?: string;
  nativeID?: string;
  value?: string;
  onChangeText?(text: string): void;
  onChange?(time: string): void;
  onPress?(): void | Promise<void>;
  onRequestClose?(): void;
};
const mounted = new Set<Control>();
function capture(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return props.children;
}
function leaf(props: Control) {
  capture(props);
  return null;
}
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: () => undefined },
  StyleSheet: { create: (styles: object) => styles, absoluteFill: {} },
  BackHandler: { addEventListener: () => ({ remove() {} }) },
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2 }),
  View: capture,
  Modal: capture,
  KeyboardAvoidingView: capture,
  Text: leaf,
  TextInput: leaf,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: leaf,
  Pressable: capture,
  ErrorText: leaf,
  Heading: leaf,
}));
vi.mock('../src/FormScrollView', () => ({
  FormScrollView: capture,
  FormGroup: capture,
  FormSection: capture,
  FormButton: leaf,
}));
vi.mock('../src/CalendarTimePicker', () => ({ TimeWheels: leaf }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
const t = DICTIONARIES.pl;
const date = '2027-01-31';
const block: TimeBlock = {
  id: 'block',
  locationId: 'loc',
  staffId: 'anna',
  date,
  time: '22:30',
  start: '2027-01-31T22:30:00+01:00',
  end: '2027-01-31T23:30:00+01:00',
  reason: 'Break',
  version: 1,
  seriesId: null,
  deleted: false,
  updatedAt: '2027-01-30T12:00:00Z',
};

beforeEach(() => {
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function open() {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'timeBlocks').mockResolvedValue([]);
  const write = vi.spyOn(api, 'addTimeBlock').mockResolvedValue(block);
  const onSaved = vi.fn();
  const onBack = vi.fn();
  act(() =>
    root.render(
      createElement(BlockScreen, {
        api,
        t,
        date,
        today: '2027-01-30',
        locale: 'pl',
        timeZone: 'Europe/Warsaw',
        salon: {
          orgId: 'org',
          orgName: 'Studio',
          locationId: 'loc',
          locationName: 'Salon',
          city: '',
          role: 'owner',
          currency: 'PLN',
        },
        targets: [{ staffId: 'anna', name: 'Anna' }],
        selection: { date, staffId: 'anna', start: 1350, end: 1410, step: 15 },
        onSaved,
        onBack,
      }),
    ),
  );
  return { read, write, onSaved, onBack };
}

const find = (match: (control: Control) => boolean) => [...mounted].find(match);
const control = (label: string) =>
  find((c) => (c.a11yLabel ?? c.accessibilityLabel ?? c.label) === label)!;
const reason = () => control(t.touch.optionalReason);
const wheels = () => find((c) => !!c.onChange);
const press = async (label: string) => {
  await act(async () => {
    await control(label).onPress!();
  });
};
const end = t.touch.end + ' · 23:30';

it('rejects an earlier end on the same day, then saves it next month with an empty reason', async () => {
  const { read, write, onSaved } = open();
  await press(end);
  expect(wheels()).toMatchObject({ end: true, value: '23:30', step: 15 });
  act(() => wheels()!.onChange!('00:15'));
  await press(t.salon.save);
  expect(
    find((c) => Array.isArray(c.children) && c.children.includes(t.blocks.badRange)),
  ).toBeDefined();
  expect(read).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();

  act(() => {
    void find((c) => c.testID === 'block-details')!.onPress!();
  });
  expect(control(t.touch.end)).toMatchObject({
    'aria-invalid': true,
    'aria-describedby': 'block-end-error',
  });
  await press(t.touch.end + ' · ' + t.schedule.later);
  expect(find((c) => c.nativeID === 'block-end-error')).toBeUndefined();
  expect(control(t.touch.end + ' · 00:15')).toBeDefined();
  await press(t.salon.save);
  expect(write.mock.calls[0]?.[2]).toEqual({
    staffId: 'anna',
    start: block.start,
    end: '2027-02-01T00:15:00+01:00',
    reason: '',
  });
  expect(onSaved).toHaveBeenCalledWith(t.touch.saved);
});

it('keeps the maximum multiline reason on rejection and submits the correction once on double tap', async () => {
  const { write, onSaved } = open();
  const long = 'Przerwa  \n'.repeat(19) + '1234567890';
  expect(reason()).toMatchObject({ multiline: true, maxLength: 200, 'aria-required': false });
  act(() => reason().onChangeText!(long));
  write.mockRejectedValueOnce(
    new ApiError(400, 'Invalid', 'VALIDATION_ERROR', [{ path: 'reason', message: 'Invalid' }]),
  );
  await press(t.salon.save);
  expect(write.mock.calls[0]?.[2].reason).toBe(long);
  expect(onSaved).not.toHaveBeenCalled();
  expect(reason()).toMatchObject({
    value: long,
    editable: true,
    'aria-invalid': true,
    'aria-describedby': 'block-reason-error',
  });
  expect(find((c) => c.nativeID === 'block-reason-error')).toBeDefined();
  act(() => reason().onChangeText!(' Break '));
  expect(reason()).toMatchObject({ 'aria-invalid': false });
  expect(find((c) => c.nativeID === 'block-reason-error')).toBeUndefined();
  const save = control(t.salon.save).onPress!;
  await act(async () => {
    await Promise.all([save(), save()]);
  });
  expect(write).toHaveBeenCalledTimes(2);
  expect(write.mock.calls[1]?.[2]).toEqual({ ...write.mock.calls[0]?.[2], reason: 'Break' });
  expect(write.mock.calls[1]?.[3]).not.toBe(write.mock.calls[0]?.[3]);
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it('restores the selected start wheel after a failed save at 320 px and 200% font size', async () => {
  const { write, onSaved, onBack } = open();
  const start = t.touch.start + ' · 22:30';
  await press(start);
  act(() => wheels()!.onChange!('23:45'));
  const shifted = t.touch.start + ' · 23:45';
  expect(control(t.touch.end + ' · 00:45')).toBeDefined();
  expect([...mounted]).toContainEqual(
    expect.objectContaining({
      style: expect.arrayContaining([
        expect.objectContaining({ flexDirection: 'column', alignItems: 'stretch' }),
      ]),
    }),
  );
  const pending = Promise.withResolvers<TimeBlock>();
  write.mockReturnValueOnce(pending.promise);
  await act(async () => {
    void control(t.salon.save).onPress!();
  });
  expect(control(shifted)).toMatchObject({
    accessibilityState: { expanded: false, disabled: true },
  });
  expect(wheels()).toBeUndefined();
  act(() => find((c) => !!c.onRequestClose)!.onRequestClose!());
  expect(onBack).not.toHaveBeenCalled();
  await act(async () => pending.reject(new TypeError('Network request failed')));
  expect(find((c) => c.children === t.error.network)).toBeDefined();
  expect(control(shifted)).toMatchObject({
    accessibilityState: { expanded: true, disabled: false },
  });
  expect(wheels()).toMatchObject({ value: '23:45', label: t.touch.start });
  act(() => wheels()!.onChange!('23:30'));
  await press(t.salon.save);
  expect(write.mock.calls[1]?.[2]).toMatchObject({
    start: '2027-01-31T23:30:00+01:00',
    end: '2027-02-01T00:30:00+01:00',
  });
  expect(find((c) => c.children === t.error.network)).toBeUndefined();
  expect(onSaved).toHaveBeenCalledTimes(1);
});
