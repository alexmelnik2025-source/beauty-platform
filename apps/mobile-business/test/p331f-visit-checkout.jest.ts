import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import { BusinessApi, type AppointmentDetail } from '../src/api';
import type { Settlement } from '../src/checkout';
import { DICTIONARIES } from '../src/i18n';
import { VisitCheckout } from '../src/screens/VisitCheckout';

// Keep React state and effects real. Register only mounted native controls and text.
type Control = {
  label?: string;
  accessibilityHint?: string;
  'aria-invalid'?: boolean;
  value?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  disabled?: boolean;
  busy?: boolean;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
};
const controls = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function MockGroup({ children }: Control) {
  return children;
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  View: MockGroup,
  Text: MockControl,
  TextInput: MockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: MockControl,
  Pressable: MockControl,
  ErrorText: MockControl,
  Heading: MockControl,
  Card: MockGroup,
}));
jest.mock('../src/screens/VisitActionLayout', () => ({
  VisitActionLayout: ({
    children,
    error,
    action,
  }: {
    children: ReactNode;
    error: ReactNode;
    action: ReactNode;
  }) => createElement(Fragment, null, children, error, action),
}));
jest.mock('../src/screens/ProductSalesSection', () => ({ ProductSalesSection: () => null }));
jest.mock('../src/screens/VisitVoucherSection', () => ({ VisitVoucherSection: () => null }));
const t = DICTIONARIES.ru;
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'staff',
  currency: 'PLN',
} as const;
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
let root: { render(node: ReactNode): void; unmount(): void };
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
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});

const visit = {
  id: 'v',
  service: { id: 's', name: 'Cut' },
  staff: { id: 'a', displayName: 'Ada' },
  time: '12:00',
  priceGrosze: 10000,
  tipGrosze: 0,
} as AppointmentDetail;
const onPay = jest.fn<(settlement: Settlement) => void>();
beforeEach(() => {
  onPay.mockClear();
});
const render = (busy = false, error?: string) =>
  act(async () =>
    root.render(
      createElement(VisitCheckout, {
        api,
        salon,
        visit,
        t,
        locale: 'ru',
        timeZone: 'Europe/Warsaw',
        busy,
        error,
        onPay,
        onClose: jest.fn(),
      }),
    ),
  );
const find = (label: string) =>
  [...controls].find((c) => (c.label ?? c.accessibilityLabel) === label)!;
const action = () => [...controls].find((c) => c.label?.endsWith(t.checkout.settle))!;
const press = (label: string) => act(async () => find(label).onPress!());
const cash = t.visit.paymentMethods.cash;
const mixed = t.checkout.mixed + ' (' + t.checkout.mixedHint + ')';
const cashField = () => [...controls].find((c) => c.onChangeText && c.accessibilityLabel === cash)!;
const change = (value: string) => act(async () => cashField().onChangeText!(value));

it('submits once before busy arrives and keeps the split for a manual network retry', async () => {
  await render();
  await press(mixed);
  await change('12,34');
  const pay = action().onPress!;
  await act(async () => {
    pay();
    pay();
  });
  expect(onPay).toHaveBeenCalledTimes(1);
  await render(true);
  await act(async () => pay());
  await render(false, t.error.network);
  expect([...controls].map((c) => c.children)).toContain(t.error.network);
  expect(cashField().value).toBe('12,34');
  expect(onPay).toHaveBeenCalledTimes(1);
  await act(async () => action().onPress!());
  expect(onPay).toHaveBeenCalledTimes(2);
  expect(onPay.mock.calls[1]).toEqual(onPay.mock.calls[0]);
  expect(onPay).toHaveBeenLastCalledWith({
    dueGrosze: 10000,
    checkout: {
      method: 'mixed',
      cashGrosze: 1234,
      totalGrosze: 10000,
      discountGrosze: 0,
      tipGrosze: 0,
      serviceIds: [],
    },
  });
});

it('allows another transfer after an immediate network error without a busy frame', async () => {
  await render();
  await press(t.visit.paymentMethods.transfer);
  await act(async () => {
    action().onPress!();
    action().onPress!();
  });
  expect(onPay).toHaveBeenCalledTimes(1);
  await render(false, t.error.network);
  await act(async () => action().onPress!());
  expect(onPay).toHaveBeenCalledTimes(2);
});

it('exposes the mixed cash error on the input until corrected', async () => {
  await render();
  await press(mixed);
  await change('100');
  expect(action().disabled).toBe(true);
  expect(cashField()['aria-invalid']).toBe(true);
  expect(cashField().accessibilityHint).toBe(t.checkout.invalid);
  await change('99,99');
  expect(cashField()['aria-invalid']).toBe(false);
  expect(cashField().accessibilityHint).toBeUndefined();
  expect(action().disabled).toBe(false);
});
