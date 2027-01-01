import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import { BusinessApi, type AppointmentDetail } from '../src/api';
import type { Settlement } from '../src/checkout';
import { DICTIONARIES, fill } from '../src/i18n';
import { VisitCheckout } from '../src/screens/VisitCheckout';
import { VisitCouponsSection } from '../src/screens/VisitCouponsSection';

// Keep React state and effects real. Register only mounted native controls and text.
type Control = {
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  disabled?: boolean;
  busy?: boolean;
  onPress?: () => void;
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
  BusinessNetworkContext: jest.requireActual<typeof import('react')>('react').createContext(null),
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
const t = DICTIONARIES.pl;
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'staff',
  currency: 'PLN',
} as const;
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

const c = t.visit.coupons;
const visit = {
  id: 'visit',
  version: 1,
  status: 'completed',
  paidAt: null,
  customer: { id: 'client' },
  service: { id: 'cut', name: 'Cut' },
  staff: { id: 'staff', displayName: 'Ada' },
  time: '12:00',
  priceGrosze: 10001,
  discountGrosze: 0,
  tipGrosze: 0,
} as AppointmentDetail;

function offer(id: string, percent: number, discountGrosze: number) {
  return {
    id,
    name: id,
    code: id.toUpperCase(),
    kind: 'discount_percent' as const,
    discountPercent: percent,
    discountGrosze,
    version: 1,
    problem: null,
    expiresAt: null,
  };
}
function button(label: string) {
  const match = [...controls].find(
    (x) => x.onPress && (x.a11yLabel ?? x.accessibilityLabel ?? x.label) === label,
  );
  if (!match) throw new Error('Missing button: ' + label);
  return match;
}
async function press(label: string, twice = false) {
  const target = button(label);
  expect(target.busy || target.disabled).toBeFalsy();
  await act(async () => {
    target.onPress!();
    if (twice) target.onPress!();
  });
}

function flow(initial = visit) {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const common = { api, salon: { ...salon }, t, locale: 'pl' as const };
  const onPay = jest.fn<(settlement: Settlement) => void>();
  let current = initial;
  function showCoupons() {
    root.render(
      createElement(VisitCouponsSection, {
        ...common,
        visit: current,
        onVisit(next) {
          current = next;
          showCoupons();
        },
      }),
    );
  }
  return {
    api,
    onPay,
    coupons: () => act(async () => showCoupons()),
    checkout: (busy = false, error?: string) =>
      act(async () =>
        root.render(
          createElement(VisitCheckout, {
            ...common,
            visit: current,
            timeZone: 'Europe/Warsaw',
            busy,
            error,
            onPay,
            onClose: jest.fn(),
          }),
        ),
      ),
  };
}
const useCoupon = (code: string) => fill(c.useOne, { code });
const pay = (amount: string) => amount + '\u00a0zł · ' + t.checkout.settle;
function expectBalance(amount: string) {
  expect([...controls].map((x) => x.children)).toContain(
    fill(c.toPay, { amount: amount + '\u00a0zł' }),
  );
}
function cashPayment(dueGrosze: number) {
  return {
    dueGrosze,
    checkout: {
      method: 'cash',
      serviceIds: [],
      discountGrosze: 0,
      tipGrosze: 0,
      totalGrosze: dueGrosze,
    },
  };
}

it('closes a zero-priced visit once without adding a percentage tip', async () => {
  const screen = flow({ ...visit, priceGrosze: 0 });
  await screen.checkout();
  await press('10%');
  await press(t.visit.paymentMethods.cash);
  await press(pay('0,00'), true);
  expect(screen.onPay.mock.calls).toEqual([[cashPayment(0)]]);
});

it('uses the confirmed discount when a coupon exceeds the remaining bill', async () => {
  const first = offer('first', 60, 6000);
  const second = offer('second', 50, 5000);
  const screen = flow({ ...visit, discountGrosze: 6000 });
  jest
    .spyOn(screen.api, 'visitCoupons')
    .mockResolvedValueOnce({ tier: null, applied: [first], available: [second] })
    .mockResolvedValue({
      tier: null,
      applied: [first, { ...second, discountGrosze: 4001 }],
      available: [],
    });
  const apply = jest
    .spyOn(screen.api, 'applyVisitCoupon')
    .mockResolvedValue({ ...visit, version: 2, discountGrosze: 10001 });
  await screen.coupons();
  expectBalance('40,01');
  await press(useCoupon(second.code), true);
  expect(apply.mock.calls).toEqual([['org', 'loc', 'visit', 1, { couponId: second.id }]]);
  expectBalance('0,00');
  await screen.checkout();
  await press(t.visit.paymentMethods.cash);
  await press(pay('0,00'));
  expect(screen.onPay.mock.calls).toEqual([[cashPayment(0)]]);
});

it('rechecks a lost second coupon write and retries only the outstanding grosz at checkout', async () => {
  const first = offer('first', 40, 4000);
  const second = offer('second', 60, 6000);
  const screen = flow();
  const afterFirst = { ...visit, version: 2, discountGrosze: 4000 };
  const afterBoth = { ...visit, version: 3, discountGrosze: 10000 };
  const one = { tier: null, applied: [first], available: [second] };
  jest
    .spyOn(screen.api, 'visitCoupons')
    .mockResolvedValueOnce({ tier: null, applied: [], available: [first, second] })
    .mockResolvedValueOnce(one)
    .mockResolvedValueOnce(one)
    .mockResolvedValue({ tier: null, applied: [first, second], available: [] });
  const read = jest.spyOn(screen.api, 'appointment').mockResolvedValue(afterFirst);
  const apply = jest
    .spyOn(screen.api, 'applyVisitCoupon')
    .mockResolvedValueOnce(afterFirst)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(afterBoth);
  await screen.coupons();
  await press(useCoupon(first.code));
  expectBalance('60,01');
  await press(useCoupon(second.code), true);
  expect(read).toHaveBeenCalledWith('org', 'loc', 'visit');
  expect(apply).toHaveBeenCalledTimes(2);
  expectBalance('60,01');
  await press(useCoupon(second.code), true);
  expectBalance('0,01');
  expect(apply.mock.calls).toEqual([
    ['org', 'loc', 'visit', 1, { couponId: first.id }],
    ['org', 'loc', 'visit', 2, { couponId: second.id }],
    ['org', 'loc', 'visit', 2, { couponId: second.id }],
  ]);
  await screen.checkout();
  await press(t.visit.paymentMethods.cash);
  await press(pay('0,01'), true);
  await screen.checkout(true);
  await screen.checkout(false, t.error.network);
  expect(screen.onPay.mock.calls).toEqual([[cashPayment(1)]]);
  await press(pay('0,01'), true);
  expect(screen.onPay.mock.calls).toEqual([[cashPayment(1)], [cashPayment(1)]]);
  expect(apply).toHaveBeenCalledTimes(3);
});
