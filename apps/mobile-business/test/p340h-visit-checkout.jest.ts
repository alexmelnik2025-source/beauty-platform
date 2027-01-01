import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import { BusinessApi, type AppointmentDetail } from '../src/api';
import type { Settlement } from '../src/checkout';
import { DICTIONARIES } from '../src/i18n';
import { VisitCheckout } from '../src/screens/VisitCheckout';

// Keep React state and effects real. Register only mounted native controls and text.
type Control = {
  label?: string;
  accessibilityRole?: string;
  style?: object;
  accessibilityLabel?: string;
  children?: ReactNode;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
};
const controls = new Set<Control>();
function useRegister(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
}
function MockControl(props: Control) {
  useRegister(props);
  return null;
}
function MockGroup(props: Control) {
  useRegister(props);
  return props.children;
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
  status: 'completed',
  version: 1,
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
const render = (data = visit, busy = false, error?: string) =>
  act(async () =>
    root.render(
      createElement(VisitCheckout, {
        api,
        salon,
        visit: data,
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
it.each([
  { productsGrosze: '500' },
  { discountGrosze: '20' },
  { voucherGrosze: '10' },
  { paidBonusGrosze: -1 },
  { priceGrosze: undefined },
  { paidAt: 'now' },
  { productsGrosze: 1.5 },
  { serviceOptions: [{ id: 's', name: 'Extra', priceGrosze: '500' }] },
  { tipGrosze: '0' },
])('blocks an unsafe bill %o', async (patch) => {
  await render({ ...visit, ...patch } as AppointmentDetail);
  expect(action()).toBeUndefined();
  expect(find(t.visit.close)).toBeDefined();
  expect([...controls].map((c) => c.children)).toContain(t.checkout.changed);
  expect(onPay).not.toHaveBeenCalled();
});

it('keeps the payment lock across unrelated renders before busy and drops stale taps after leaving', async () => {
  await render();
  await press(cash);
  await act(async () => action().onPress!());
  await render({ ...visit });
  await act(async () => action().onPress!());
  expect(onPay).toHaveBeenCalledTimes(1);
  await render(visit, false, t.error.network);
  const late = action().onPress!;
  await act(async () => root.render(null));
  await act(async () => late());
  expect(onPay).toHaveBeenCalledTimes(1);
});

it('allows another payment after a lost connection that only the banner reports', async () => {
  await render();
  await press(cash);
  await act(async () => action().onPress!());
  await render(visit, true);
  await render(visit, false);
  await act(async () => action().onPress!());
  expect(onPay).toHaveBeenCalledTimes(2);
});

it('labels and stacks bonus remainder choices at 320px and 200% and ignores a double tap', async () => {
  await render({ ...visit, availableBonusGrosze: 2500 });
  await press(t.visit.paymentMethods.bonusy);
  const radio = [...controls].find(
    (c) => c.accessibilityRole === 'radio' && c.accessibilityLabel === cash,
  )!;
  const group = [...controls].find((c) => c.accessibilityRole === 'radiogroup')!;
  expect(group.accessibilityLabel).toContain('75,00');
  expect(group.style).not.toHaveProperty('flexDirection', 'row');
  expect(radio).toBeDefined();
  await act(async () => {
    radio.onPress!();
    radio.onPress!();
  });
  await act(async () => action().onPress!());
  expect(onPay).toHaveBeenCalledWith({
    dueGrosze: 10000,
    method: 'cash',
    bonusGrosze: 2500,
    tipGrosze: 0,
  });
});

it('discards a late voucher balance after leaving checkout', async () => {
  let finish!: () => void;
  const read = jest.spyOn(api, 'visitVoucherBalance').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ status: 'active', balanceGrosze: 10000, validUntil: null });
      }),
  );
  await render();
  await press(t.checkout.voucher);
  await act(async () => find(t.checkout.code).onChangeText!('ABCD1234'));
  await act(async () => root.render(null));
  expect(read.mock.calls[0]?.[4]?.aborted).toBe(true);
  await act(async () => finish());
  expect(controls.size).toBe(0);
  expect(onPay).not.toHaveBeenCalled();
});

it('drops an old payment handler after the product total changes', async () => {
  await render();
  await press(cash);
  const old = action().onPress!;
  await render({ ...visit, productsGrosze: 250 });
  await act(async () => old());
  expect(onPay).not.toHaveBeenCalled();
  await act(async () => action().onPress!());
  expect(onPay).toHaveBeenCalledWith(expect.objectContaining({ dueGrosze: 10250 }));
});
