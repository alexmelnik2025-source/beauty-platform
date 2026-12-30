import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import type { ShippingOrder } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { pickupDesk } from '../src/pickupWords';
import { PickupSearch } from '../src/screens/PickupSearch';
import { formWords } from '../src/screens/productFormWords';

type Control = {
  children?: ReactNode;
  role?: string;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  onPress?: () => void | Promise<void>;
  onChangeText?: (text: string) => void;
  nativeID?: string;
  'aria-describedby'?: string;
  onMountError?: () => void;
  onBarcodeScanned?: (event: { data: string }) => void;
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
  useWindowDimensions: () => ({ fontScale: 1 }),
  View: mockControl,
  Pressable: mockControl,
  TextInput: mockControl,
  Text: (props: Control) => {
    mockControl(props);
    return null;
  },
}));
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
const scanner = () => [...mounted].find((c) => c.onBarcodeScanned)!;
const field = () => [...mounted].find((c) => c.onChangeText)!;
const alert = () => [...mounted].find((c) => c.role === 'alert');
describe.each(['pl', 'en', 'uk', 'ru'] as const)('pickup search (%s)', (locale) => {
  const t = DICTIONARIES[locale];
  const close = t.shipping.back;
  const scan = formWords[locale].scan;
  const change = jest.fn();
  function search(value: string, orders: ShippingOrder[] | null = [], hasMatches = false) {
    render(
      h(PickupSearch, {
        locale,
        value,
        orders,
        hasMatches,
        change,
        disabled: false,
        close,
        canScan: true,
      }),
    );
  }
  it('normalizes complete tickets only and links the current error to the field', () => {
    search('   ');
    expect(alert()).toBeUndefined();
    expect(field().accessibilityLabel).toBe(t.businessMenu.orders.search);
    act(() => field().onChangeText!('Anna B'));
    expect(change).toHaveBeenLastCalledWith('Anna B');
    act(() => field().onChangeText!(' #aB cd\tEf12 '));
    expect(change).toHaveBeenLastCalledWith('ABCDEF12');
    search('ABCDEF12', null);
    expect(alert()).toBeUndefined();
    search('ABCDEF12');
    expect(field().accessibilityHint).toBe(pickupDesk[locale].missing);
    expect(alert()!.nativeID).toBeTruthy();
    expect(field()['aria-describedby']).toBe(alert()!.nativeID);
    search(
      '12345678',
      [
        { id: 'abcdef12-old', pickupAt: '2026-12-29', status: 'cancelled' },
        { id: '12345678-new', pickupAt: '2026-12-29', status: 'accepted' },
      ] as ShippingOrder[],
      true,
    );
    expect(alert()).toBeUndefined();
    expect(field().accessibilityHint).toBeUndefined();
    expect(field()['aria-describedby']).toBeUndefined();
  });
  it('ignores a late camera error after a successful search', async () => {
    search('');
    await act(async () => {
      await button(scan).onPress!();
    });
    const old = scanner();
    act(() => old.onBarcodeScanned!({ data: 'abcdef12' }));
    expect(change).toHaveBeenLastCalledWith('ABCDEF12');
    search('ABCDEF12', null);
    act(() => old.onMountError!());
    expect(alert()).toBeUndefined();
  });
  it('accepts only the new scan after closing and reopening', async () => {
    search('');
    await act(async () => {
      await button(scan).onPress!();
    });
    const old = scanner();
    await act(async () => {
      await button(close).onPress!();
    });
    await act(async () => {
      await button(scan).onPress!();
    });
    change.mockClear();
    act(() => old.onBarcodeScanned!({ data: 'deadbeef' }));
    expect(change).not.toHaveBeenCalled();
    act(() => scanner().onBarcodeScanned!({ data: 'abcdef12' }));
    expect(change).toHaveBeenCalledWith('ABCDEF12');
  });
});
