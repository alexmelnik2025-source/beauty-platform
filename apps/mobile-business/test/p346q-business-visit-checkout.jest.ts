import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import { BusinessApi, type AppointmentDetail } from '../src/api';
import { visitMoney, type Settlement } from '../src/checkout';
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
  editable?: boolean;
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

const w = t.checkout;
const cash = t.visit.paymentMethods.cash;
const visit = {
  id: 'visit',
  status: 'completed',
  service: { id: 'cut', name: 'Cut' },
  staff: { id: 'staff', displayName: 'Ada' },
  time: '12:00',
  priceGrosze: 10000,
  tipGrosze: 0,
} as AppointmentDetail;

function checkout(overrides: Partial<AppointmentDetail> = {}) {
  const onPay = jest.fn<(settlement: Settlement) => void>();
  const appointment = { ...visit, ...overrides };
  const render = (busy = false, error?: string) =>
    act(async () =>
      root.render(
        createElement(VisitCheckout, {
          api,
          salon,
          visit: appointment,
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
  return { render, onPay };
}

function control(label: string) {
  const match = [...controls].find((c) => (c.label ?? c.accessibilityLabel) === label);
  if (!match) throw new Error(`Missing checkout control: ${label}`);
  return match;
}
const press = (label: string) => act(async () => control(label).onPress!());
const payLabel = (amount: number) => visitMoney(amount, salon.currency, 'ru') + ' · ' + w.settle;
const discount = () => control(w.discount + ' (zł)');
const changeDiscount = (value: string) => act(async () => discount().onChangeText!(value));

it('charges only products with no priced service or extra options, even with a percentage tip', async () => {
  const { render, onPay } = checkout({
    service: { id: 'base', name: '' },
    priceGrosze: 0,
    serviceOptions: [],
    productsGrosze: 1234,
  });
  await render();
  await press(w.add);
  await press('10%');
  await press(cash);
  expect(control(payLabel(1234)).disabled).toBe(false);
  await press(payLabel(1234));
  expect(onPay).toHaveBeenCalledWith({
    dueGrosze: 1234,
    checkout: {
      method: 'cash',
      serviceIds: [],
      discountGrosze: 0,
      tipGrosze: 0,
      totalGrosze: 1234,
    },
  });
});

it('blocks a discount one grosz above the remaining service price and accepts the exact limit', async () => {
  const { render, onPay } = checkout({ discountGrosze: 1500, productsGrosze: 1200 });
  await render();
  await press(cash);
  await press(w.discount);
  // First exceed the whole bill, then only the service portion.
  for (const value of ['97,01', '85,01']) {
    await changeDiscount(value);
    expect(discount()['aria-invalid']).toBe(true);
    expect(discount().accessibilityHint).toBe(w.invalid);
    const action = [...controls].find((c) => c.label?.endsWith(w.settle))!;
    expect(action.disabled).toBe(true);
    await act(async () => action.onPress!());
    expect(onPay).not.toHaveBeenCalled();
  }

  await changeDiscount('85,00');
  expect(discount()['aria-invalid']).toBe(false);
  expect(discount().accessibilityHint).toBeUndefined();
  expect(control(payLabel(1200)).disabled).toBe(false);
  await press(payLabel(1200));
  expect(onPay).toHaveBeenCalledWith({
    dueGrosze: 9700,
    checkout: {
      method: 'cash',
      serviceIds: [],
      discountGrosze: 8500,
      tipGrosze: 0,
      totalGrosze: 1200,
    },
  });
});

it('keeps the card tip decision and discount across identical failures and sends each retry once', async () => {
  const { render, onPay } = checkout();
  await render();
  await press(w.discount);
  await changeDiscount('10');
  await press('10%');
  await press(w.terminal);
  const label = payLabel(9900);
  expect(control(label).disabled).toBe(true);
  await press(w.later);
  await press(label);
  await render(true);
  expect(discount().editable).toBe(false);
  expect(control(label).busy).toBe(true);

  for (const attempt of [1, 2]) {
    // The second failure arrives before the parent commits another busy frame.
    await render(false, t.error.network);
    expect([...controls].map((c) => c.children)).toContain(t.error.network);
    expect(onPay).toHaveBeenCalledTimes(attempt);
    expect(discount().value).toBe('10');
    expect(control(label).disabled).toBe(false);
    const retry = control(label).onPress!;
    await act(async () => {
      retry();
      retry();
    });
    expect(onPay).toHaveBeenCalledTimes(attempt + 1);
    expect(onPay).toHaveBeenLastCalledWith({
      dueGrosze: 10000,
      checkout: {
        method: 'card',
        serviceIds: [],
        discountGrosze: 1000,
        tipGrosze: 900,
        payTipNow: false,
        totalGrosze: 9900,
      },
    });
  }
});
