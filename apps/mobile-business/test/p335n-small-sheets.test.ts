import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type DaySettlement, type Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { BlockSheet, BlockTimes } from '../src/screens/BlockSheet';
import { DrinkMenuEditor } from '../src/screens/DrinkMenuEditor';
import { DayNotes, PaymentNote, TipAndNote } from '../src/screens/PaymentNote';
import { SalonDraft } from '../src/screens/SalonDraft';
import { SalonPlace, placeWords } from '../src/screens/SalonPlace';

type Control = {
  children?: ReactNode;
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityState?: { expanded: boolean };
  accessibilityHint?: string;
  role?: string;
  testID?: string;
  busy?: boolean;
  multiline?: boolean;
  value?: string;
  style?: unknown;
  onChangeText?(text: string): void;
  onPress?(): void | Promise<void>;
  onRequestClose?(): void;
  onAccessibilityEscape?(): void;
  onTouchStart?(event: ReturnType<typeof touch>): void;
  onTouchEnd?(event: ReturnType<typeof touch>): void;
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
const { pick, find } = vi.hoisted(() => ({ pick: vi.fn(), find: vi.fn() }));
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: pick }));
vi.mock('../src/placeByAddress', () => ({ findsPlaces: true, placeByAddress: find }));
vi.mock('../src/screens/HistoryScreen', () => ({ withNetworkTimeout: (p: Promise<unknown>) => p }));
vi.mock('../src/FormScrollView', () => ({ FormGroup: capture }));
vi.mock('../src/CalendarTimePicker', () => ({ TimeWheels: leaf, CalendarTimePicker: leaf }));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: leaf,
  Pressable: capture,
  Card: capture,
  ErrorText: leaf,
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: () => undefined },
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  ScrollView: capture,
  BackHandler: { addEventListener: () => ({ remove() {} }) },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: capture,
  Modal: capture,
  KeyboardAvoidingView: capture,
  Text: leaf,
  TextInput: leaf,
  Image: leaf,
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
let draft: SalonDraft;
const t = DICTIONARIES.ru;
const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
const render = (node: ReactNode) => act(() => root.render(node));
const control = (label: string) =>
  [...mounted].find((c) => (c.a11yLabel ?? c.accessibilityLabel ?? c.label) === label)!;
const texts = () =>
  [...mounted].map((c) => c.children).filter((value) => typeof value === 'string');
const press = async (label: string) => {
  await act(async () => {
    await control(label).onPress!();
  });
};

beforeEach(() => {
  pick.mockReset();
  find.mockReset();
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
  draft = SalonDraft.restore(
    { name: 'Studio', city: 'Warsaw', addressLine: 'Test 1' } as Location,
    {},
  );
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function touch(x: number, y: number) {
  const points = [{ pageX: x, pageY: y }];
  return { nativeEvent: { touches: points, changedTouches: points } };
}
it.each([true, false])('respects busy=%s for system back, escape and downward swipes', (busy) => {
  const close = vi.fn();
  render(h(BlockSheet, { close, busy, closeLabel: t.visit.close, children: null }));
  expect(control(t.visit.close)).toBeDefined();
  const handle = [...mounted].find((c) => c.testID === 'block-handle')!;
  handle.onTouchStart!(touch(0, 0));
  handle.onTouchEnd!(touch(60, 44));
  expect(close).not.toHaveBeenCalled();
  handle.onTouchStart!(touch(0, 0));
  handle.onTouchEnd!(touch(0, 44));
  handle.onTouchEnd!(touch(0, 44));
  [...mounted].find((c) => c.onAccessibilityEscape)!.onAccessibilityEscape!();
  [...mounted].find((c) => c.onRequestClose)!.onRequestClose!();
  expect(close).toHaveBeenCalledTimes(busy ? 0 : 3);
});

it('stacks times at 320 and 200% and never announces hidden wheels as expanded', async () => {
  const times = (disabled: boolean) =>
    h(BlockTimes, {
      t,
      step: 15,
      disabled,
      from: '09:00',
      to: '10:00',
      start: vi.fn(),
      end: vi.fn(),
    });
  render(times(false));
  expect(
    [...mounted].some((c) => Array.isArray(c.style) && c.style[1]?.flexDirection === 'column'),
  ).toBe(true);
  const start = t.touch.start + ' · 09:00';
  await press(start);
  expect(control(start).accessibilityState?.expanded).toBe(true);
  expect(control(t.touch.end + ' · 10:00').accessibilityState?.expanded).toBe(false);
  render(times(true));
  expect(control(start).accessibilityState?.expanded).toBe(false);
});

function drinks() {
  render(h(DrinkMenuEditor, { draft, api, t, busy: false, validate: true, errors: {} }));
}
const photo = t.settings.questions.addPhoto;
it('adds one blank row on double press and allows a photo retry after denial', async () => {
  drinks();
  const add = control(t.salon.addDrink);
  add.onPress!();
  add.onPress!();
  drinks();
  expect(draft.values.drinkMenu).toHaveLength(1);
  expect(control(t.salon.drinkName)).toMatchObject({
    accessibilityHint: t.salon.drinkNameError,
  });
  pick
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ assets: [{ uri: 'file://tea' }] });
  await press(photo);
  expect([...mounted].some((c) => String(c.children).includes(t.salon.photoNoAccess))).toBe(true);
  await press(photo);
  expect(draft.values.drinkMenu[0]?.photo?.uri).toBe('file://tea');
});
it('ignores a late photo after leaving the editor and opens only one picker', async () => {
  draft.change('drinkMenu', [{ key: 'tea', name: '', photoUrl: null }]);
  drinks();
  const { drink, newDrink } = t.settings.questions;
  await press(drink + ': ' + newDrink);
  let resolve!: (value: object) => void;
  pick.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  act(() => {
    void control(photo).onPress!();
    void control(photo).onPress!();
  });
  expect(pick).toHaveBeenCalledTimes(1);
  render(null);
  await act(async () => {
    resolve({ assets: [{ uri: 'file://late' }] });
  });
  expect(draft.values.drinkMenu[0]?.photo).toBeUndefined();
});

it('keeps the payment draft on failure, retries once and preserves newer typing', async () => {
  const save = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(undefined);
  render(h(PaymentNote, { t, note: 'Tea', about: '09:00', save }));
  await press(t.checkout.noteEdit + ': 09:00');
  const type = (value: string) => act(() => control(t.checkout.note).onChangeText!(value));
  type('   ');
  await press(t.checkout.noteSave);
  expect(save).toHaveBeenCalledWith(null);
  expect(control(t.checkout.note).value).toBe('   ');
  expect(texts()).toContain(t.error.network);
  const submit = control(t.checkout.noteSave).onPress!;
  await act(async () => {
    const pending = submit();
    await submit();
    control(t.checkout.note).onChangeText!('Coffee');
    await pending;
  });
  expect(save).toHaveBeenCalledTimes(2);
  expect(control(t.checkout.note).value).toBe('Coffee');
});
it('stacks empty tip and note fields with distinct labels at 320 and 200%', () => {
  render(
    h(TipAndNote, {
      t,
      currency: 'PLN',
      tip: '',
      note: '',
      setTip: vi.fn(),
      setNote: vi.fn(),
      badTip: false,
    }),
  );
  expect(control(t.checkout.tip).value).toBe('');
  expect(control(t.checkout.note).multiline).toBe(true);
  expect(
    [...mounted].filter((c) => Array.isArray(c.style) && c.style[1]?.flexBasis === '100%'),
  ).toHaveLength(2);
});
it('shows only the customer fallback when a day note has no time or amount', () => {
  const notes = [{ visitId: 'a', note: 'Tea' }] as DaySettlement['notes'];
  const money = vi.fn();
  render(h(DayNotes, { t, notes, money }));
  expect(texts()).toContain(t.day.walkIn);
  expect(texts()).toContain('Tea');
  expect(money).not.toHaveBeenCalled();
});

const w = placeWords.ru;
function place() {
  const props = { draft, locale: 'ru' as const, onFound: vi.fn() };
  render(h(SalonPlace, props));
}
it.each(['city', 'addressLine'] as const)(
  'requires a nonblank %s before looking up coordinates',
  async (field) => {
    draft.change(field, '  ');
    place();
    await press(w.find);
    expect(find).not.toHaveBeenCalled();
    expect(texts()).toContain(w.noAddress);
  },
);
it('reports failed and empty lookups and enables the map after retry', async () => {
  place();
  find
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ latitude: 52, longitude: 21 });
  for (const message of [w.failed, w.unknown, w.found]) {
    await press(w.find);
    expect([...mounted].find((c) => c.role === 'status')?.children).toBe(message);
    expect(control(w.find).busy).toBe(false);
  }
  expect(control(w.show)).toBeDefined();
  expect(draft.values.coordinates).toBe('52, 21');
});
it('preserves coordinates entered while the lookup is pending', async () => {
  place();
  find.mockResolvedValueOnce({ latitude: 52, longitude: 21 });
  await act(async () => {
    const pending = control(w.find).onPress!();
    draft.change('coordinates', '51, 20');
    await pending;
  });
  expect(draft.values.coordinates).toBe('51, 20');
});
