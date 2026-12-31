import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi, ShippingOrder } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { pickupDesk } from '../src/pickupWords';
import { matchPickup, scannedPickupCode } from '../src/pickupCode';
import { formWords } from '../src/screens/productFormWords';
import { HandoverSheet } from '../src/screens/OrderSheet';
import { PickupSearch } from '../src/screens/PickupSearch';
import type { SalonChoice } from '../src/screens/SalonsScreen';
type Control = {
  children?: ReactNode;
  role?: string;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityState?: { disabled?: boolean };
  disabled?: boolean;
  onPress?: () => void | Promise<void>;
  onChangeText?: (text: string) => void;
  onBarcodeScanned?: (event: { data: string }) => void;
  style?: { flexBasis?: string };
};
const mounted = new Set<Control>();
function mockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'android', select: ({ default: value }: { default: unknown }) => value },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: mockControl,
  Modal: mockControl,
  KeyboardAvoidingView: mockControl,
  ScrollView: mockControl,
  Pressable: mockControl,
  TextInput: mockControl,
  Text: (props: Control) => {
    mockControl(props);
    return null;
  },
}));
jest.mock('../src/screens/HistoryScreen', () => ({ SalonReadCache: class {} }));
const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function render(node: ReactNode) {
  act(() => root.render(node));
}
function button(label: string) {
  const matches = [...mounted].filter(
    (c) => c.accessibilityRole === 'button' && c.accessibilityLabel === label,
  );
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
jest.mock('expo-camera', () => ({
  Camera: { requestCameraPermissionsAsync: async () => ({ granted: true }) },
  CameraView: mockControl,
}));
const t = DICTIONARIES.ru;
const o = t.businessMenu.orders;
const items = [{ name: 'Balm', quantity: 2 }];
const order = { id: 'abcdef12-0000', pickupAt: '2026-12-31', status: 'accepted' } as const;
it('does not coerce numeric QR payloads or accept a missing pickup list or invalid date', () => {
  expect(scannedPickupCode(JSON.parse('12345678'))).toBeUndefined();
  expect(matchPickup(JSON.parse('null'), 'abcdef12')).toBeUndefined();
  expect(matchPickup([{ ...order, pickupAt: '  ' }], 'abcdef12')).toBeUndefined();
  expect(matchPickup([order], '# abcd ef12')).toBe(order);
  expect(matchPickup([{ ...order, status: 'delivered' }], 'abcdef12')).toBeUndefined();
});
function sheet(onHand: () => void, rows = items, busy = false) {
  render(
    h(HandoverSheet, {
      t,
      busy,
      api: {} as BusinessApi,
      salon: {} as SalonChoice,
      client: 'Anna',
      when: '10:00',
      amount: '10 zł',
      items: rows,
      onClose: jest.fn(),
      onHand,
    }),
  );
  return button(o.confirmHand);
}
it('accepts one handover in a double tap and allows retry after busy clears', async () => {
  const hand = jest.fn();
  const submit = sheet(hand).onPress!;
  await act(async () => {
    await Promise.all([submit(), submit()]);
  });
  expect(hand).toHaveBeenCalledTimes(1);
  expect(sheet(hand, items, true).disabled).toBe(true);
  const retry = sheet(hand).onPress!;
  await act(async () => {
    await retry();
  });
  expect(hand).toHaveBeenCalledTimes(2);
});
it.each(['null', '[]', '[null]', '[{"name":"Balm"}]', '[{"name":"Balm","quantity":0}]'])(
  'blocks incomplete items %s',
  (raw) => {
    const hand = jest.fn();
    const submit = sheet(hand, JSON.parse(raw));
    expect(submit.accessibilityState?.disabled).toBe(true);
    expect([...mounted].some((c) => c.role === 'alert' && c.children === t.error.network)).toBe(
      true,
    );
  },
);
function search(change: (text: string) => void, value = '') {
  render(
    h(PickupSearch, {
      locale: 'ru',
      value,
      orders: [] as ShippingOrder[],
      hasMatches: false,
      change,
      disabled: false,
      close: t.shipping.back,
      canScan: true,
    }),
  );
}
it('labels the full-width field and announces an unknown code', () => {
  search(jest.fn(), 'abcdef12');
  const field = [...mounted].find((c) => c.onChangeText)!;
  expect(field.accessibilityLabel).toBe(o.search);
  expect(field.style?.flexBasis).toBe('100%');
  expect(field.accessibilityHint).toBe(pickupDesk.ru.missing);
});
it('ignores a late ticket after leaving search', async () => {
  const change = jest.fn();
  search(change);
  await act(async () => {
    await button(formWords.ru.scan).onPress!();
  });
  const scan = [...mounted].find((c) => c.onBarcodeScanned)!.onBarcodeScanned!;
  render(null);
  act(() => scan({ data: 'abcdef12' }));
  expect(change).not.toHaveBeenCalled();
});
