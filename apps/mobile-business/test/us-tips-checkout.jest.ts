import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import { BusinessApi, type AppointmentDetail } from '../src/api';
import { visitMoney, type Settlement } from '../src/checkout';
import { showFor } from '../src/american';
import { DICTIONARIES } from '../src/i18n';
import { VisitCheckout } from '../src/screens/VisitCheckout';

// Keep React state and effects real. Register only mounted native controls and text.
type Control = {
  label?: string;
  accessibilityHint?: string;
  'aria-invalid'?: boolean;
  'aria-pressed'?: boolean;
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
const t = DICTIONARIES.en;
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'staff',
  currency: 'USD',
} as const;
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  showFor('America/New_York', 'en');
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
  showFor('Europe/Warsaw', 'pl');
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
  priceGrosze: 5000,
  productsGrosze: 2400,
  tipGrosze: 0,
} as AppointmentDetail;

function checkout(timeZone: string, overrides: Partial<AppointmentDetail> = {}) {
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
          locale: 'en',
          timeZone,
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
const payLabel = (amount: number) => visitMoney(amount, salon.currency, 'en') + ' · ' + w.settle;
const tips = ['15%, $11.10', '18%, $13.32', '20%, $14.80', 'Other amount', 'No tip'];
const chosen = () =>
  [...controls].filter((c) => tips.includes(c.accessibilityLabel ?? '') && c['aria-pressed']);
const paid = (onPay: ReturnType<typeof checkout>['onPay']) =>
  (onPay.mock.calls[0]![0] as { checkout: { tipGrosze: number; totalGrosze: number } }).checkout;

it('offers 15, 18 and 20 % of the whole bill, with nothing chosen', async () => {
  const { render, onPay } = checkout('America/New_York');
  await render();
  for (const tip of tips) expect(control(tip)).toBeDefined();
  expect(chosen()).toEqual([]);
  await press(tips[1]!);
  expect(chosen().map((c) => c.accessibilityLabel)).toEqual([tips[1]]);
  await press(cash);
  await press(payLabel(8732));
  expect(paid(onPay)).toMatchObject({ tipGrosze: 1332, totalGrosze: 8732 });
});

it('sends the amount typed under "Other amount", and nothing after "No tip"', async () => {
  const { render, onPay } = checkout('America/New_York');
  await render();
  await press('Other amount');
  await act(async () => control('Tip ($)').onChangeText!('7.25'));
  await press(cash);
  await press(payLabel(8125));
  expect(paid(onPay)).toMatchObject({ tipGrosze: 725, totalGrosze: 8125 });
  await press('No tip');
  expect(control(payLabel(7400)).disabled).toBe(false);
});

it('keeps the tip written down before', async () => {
  const { render } = checkout('America/New_York', { tipGrosze: 550 });
  await render();
  expect(chosen().map((c) => c.accessibilityLabel)).toEqual(['Other amount']);
  expect(control('Tip ($)').value).toBe('5.50');
});

it('leaves the buttons of a salon outside the USA as they were', async () => {
  showFor('Europe/Warsaw', 'en');
  const { render } = checkout('Europe/Warsaw');
  await render();
  for (const old of ['0%', '5%', '10%', w.custom]) expect(control(old)).toBeDefined();
  expect(control('0%')['aria-pressed']).toBe(true);
  for (const tip of tips) expect(() => control(tip)).toThrow();
  expect(DICTIONARIES.en.checkout.noRevenue).toBe('Tip (not revenue)');
});

describe('sales tax', () => {
  const salesTax = {
    servicePercent: 0,
    productPercent: 8.25,
    serviceTaxGrosze: 0,
    productTaxGrosze: 198,
  };

  it('is added before the tip: 50 + 24 + 1.98 + 13.32 = 89.30', async () => {
    const { render, onPay } = checkout('America/New_York', { salesTax });
    await render();
    await press(tips[1]!);
    await press(cash);
    expect([...controls].map((c) => c.children)).toContain('Sales tax on products 8.25%');
    await press(payLabel(8930));
    expect(onPay.mock.calls[0]![0].dueGrosze).toBe(7598);
    expect(paid(onPay)).toMatchObject({ tipGrosze: 1332, totalGrosze: 8930 });
  });

  it('is told apart from the tip when the server only marks the visit as paid', async () => {
    const { render, onPay } = checkout('America/New_York', {
      salesTax: { ...salesTax, servicePercent: 8.875, serviceTaxGrosze: 444 },
    });
    await render();
    await press(tips[2]!);
    await press(t.visit.paymentMethods.transfer);
    await press(payLabel(7400 + 444 + 198 + 1480));
    expect(onPay.mock.calls[0]![0]).toEqual({
      dueGrosze: 8042,
      taxedDueGrosze: 8042,
      method: 'transfer',
      tipGrosze: 1480,
    });
  });

  it('is not taken on what bonuses pay for, the service first', async () => {
    const { render } = checkout('America/New_York', {
      salesTax: { ...salesTax, servicePercent: 10, serviceTaxGrosze: 500 },
      availableBonusGrosze: 6000,
    });
    await render();
    await press(t.visit.paymentMethods.bonusy);
    // 74.00 - 60.00 leaves 14.00 of the products: 1.16 of tax.
    await press(t.visit.paymentMethods.card);
    const last = [...controls].filter((c) => c.label === payLabel(1516));
    expect(last).toHaveLength(1);
  });

  it('follows the server about what bonuses pay for', async () => {
    const { render } = checkout('America/New_York', {
      salesTax: { ...salesTax, servicePercent: 10, serviceTaxGrosze: 500 },
      availableBonusGrosze: 2400,
      availableBonusServiceGrosze: 0,
    });
    await render();
    await press(t.visit.paymentMethods.bonusy);
    // The products only: the service of 50.00 and its whole tax stay.
    await press(t.visit.paymentMethods.card);
    expect([...controls].filter((c) => c.label === payLabel(5500)).length).toBe(1);
  });

  it('finishes a bill that a gift card has paid with something over', async () => {
    const { render, onPay } = checkout('America/New_York', {
      salesTax: { ...salesTax, productPercent: 0, productTaxGrosze: 0 },
      voucherGrosze: 7598,
    });
    await render();
    await press(cash);
    expect([...controls].map((c) => c.children)).toContain('Back on the gift card');
    await press(payLabel(0));
    expect(paid(onPay)).toMatchObject({ tipGrosze: 0, totalGrosze: 0 });
  });
});
