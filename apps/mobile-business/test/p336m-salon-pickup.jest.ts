import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { matchPickup, scannedPickupCode } from '../src/pickupCode';
import { pickupQuantity } from '../src/screens/pickupQuantity';
import { DICTIONARIES } from '../src/i18n';
import { pickupDesk } from '../src/pickupWords';
import { PickupSearch } from '../src/screens/PickupSearch';
import { formWords } from '../src/screens/productFormWords';

type Control = {
  style?: { flexBasis?: string };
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
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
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
const mockPermission = jest.fn<() => Promise<{ granted: boolean }>>();
jest.mock('expo-camera', () => ({
  Camera: { requestCameraPermissionsAsync: mockPermission },
  CameraView: mockControl,
}));
const scanner = () => [...mounted].find((c) => c.onBarcodeScanned)!;
const field = () => [...mounted].find((c) => c.onChangeText)!;
const alert = () => [...mounted].find((c) => c.role === 'alert');
const locale = 'ru';
const labels = DICTIONARIES[locale].businessMenu.orders;
const scan = formWords[locale].scan;
const change = jest.fn();
function search(canScan = true) {
  render(
    h(PickupSearch, {
      locale,
      value: '',
      orders: [],
      disabled: false,
      close: DICTIONARIES[locale].shipping.back,
      hasMatches: false,
      canScan,
      change,
    }),
  );
}
beforeEach(() => {
  change.mockClear();
  mockPermission.mockReset().mockResolvedValue({ granted: true });
});
async function openScanner() {
  await act(async () => {
    await button(scan).onPress!();
  });
}

describe('pickup desk', () => {
  it('requests permission once on a double tap and consumes only the first scan', async () => {
    search();
    const press = button(scan).onPress!;
    await act(async () => {
      await Promise.all([press(), press()]);
    });
    expect(mockPermission).toHaveBeenCalledTimes(1);
    const read = scanner().onBarcodeScanned!;
    act(() => {
      read({ data: 'ab12cd34' });
      read({ data: 'deadbeef' });
    });
    expect(change).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledWith('AB12CD34');
  });
  it('does not open a scanner if access is lost while awaiting permission', async () => {
    let grant!: () => void;
    mockPermission.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          grant = () => resolve({ granted: true });
        }),
    );
    search();
    let pending: Promise<void> | void;
    await act(async () => {
      pending = button(scan).onPress!();
    });
    search(false);
    await act(async () => {
      grant();
      await pending;
    });
    expect(scanner()).toBeUndefined();
    search();
    await openScanner();
    expect(scanner()).toBeDefined();
  });
  it('ignores a queued result after leaving the screen', async () => {
    search();
    await openScanner();
    const read = scanner().onBarcodeScanned!;
    render(null);
    act(() => read({ data: 'ab12cd34' }));
    expect(change).not.toHaveBeenCalled();
  });
  it('allows retry after failure and links invalid QR feedback at 320px and 200% text', async () => {
    mockPermission.mockRejectedValueOnce(new Error());
    search();
    expect(field().style?.flexBasis).toBe('100%');
    expect(field().accessibilityLabel).toBe(labels.search);
    await openScanner();
    expect(alert()).toBeDefined();
    await openScanner();
    expect(alert()).toBeUndefined();
    act(() => scanner().onBarcodeScanned!({ data: '' }));
    expect(change).not.toHaveBeenCalled();
    expect(field().accessibilityHint).toBe(pickupDesk[locale].missing);
    expect(alert()?.nativeID).toBeTruthy();
    expect(field()['aria-describedby']).toBe(alert()?.nativeID);
  });
  it('rejects empty, malformed and ambiguous tickets and excludes already handed orders', () => {
    const ready = { id: 'ab12cd34-1', status: 'accepted', pickupAt: '2026-12-31' } as const;
    const delivered = { ...ready, id: 'ab12cd34-2', status: 'delivered' } as const;
    for (const code of ['', '  ', '#', 'ab12cd3G', 'ab12cd345']) {
      expect(matchPickup([ready], code)).toBeUndefined();
      expect(scannedPickupCode(code)).toBeUndefined();
    }
    const code = 'ab12cd34';
    expect(matchPickup([], code)).toBeUndefined();
    expect(matchPickup([ready], code)).toBe(ready);
    expect(matchPickup([delivered], code)).toBeUndefined();
    expect(matchPickup([ready, delivered], code)).toBeUndefined();
    expect(matchPickup([ready, { ...ready, id: '' }], code)).toBeUndefined();
  });
  it('counts all reserved pieces across orders, ignoring incomplete and invalid quantities', () => {
    const rows = [0, -1, 0.5, NaN, Number.MAX_SAFE_INTEGER + 1, 2, 7].map((quantity, i) => ({
      productId: String(i),
      quantity,
    }));
    expect(pickupQuantity(rows)).toBe(9);
    expect(pickupQuantity([null, {}] as unknown as typeof rows)).toBe(0);
    expect(pickupQuantity(undefined)).toBe(0);
  });
});
