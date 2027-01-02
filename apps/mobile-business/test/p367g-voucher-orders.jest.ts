import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, Fragment, createElement, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type GiftVoucherOrder } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { voucherMoney, orderWords } from '../src/voucherOrders';
import { VoucherPayment, WaitingOrders } from '../src/screens/VoucherOrdersSection';

type Control = {
  label?: string;
  accessibilityRole?: string;
  style?: { flexDirection?: string };
  accessibilityLabel?: string;
  children?: ReactNode;
  onPress?: () => void;
};
let mockWidth = 320;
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
function MockGroup(props: Control) {
  return createElement(Fragment, null, createElement(MockControl, props), props.children);
}
jest.mock('react-native', () => ({
  StyleSheet: { create: (s: unknown) => s },
  Platform: { OS: 'ios' },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  useWindowDimensions: () => ({ width: mockWidth, fontScale: 1 }),
  View: MockGroup,
  Text: MockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: MockControl,
  Pressable: MockControl,
  ErrorText: MockControl,
  Card: MockGroup,
  Heading: MockControl,
}));
jest.mock('../src/FormScrollView', () => ({ FormScrollView: MockGroup }));
jest.mock('../src/formFields', () => ({ FormField: MockControl }));

const t = DICTIONARIES.pl,
  w = orderWords.pl;
const salon = {
  orgId: 'org',
  locationId: 'loc',
  orgName: 'Org',
  locationName: 'Salon',
  city: '',
  role: 'owner',
  currency: 'PLN',
} as const;
const order: GiftVoucherOrder = {
  id: 'a',
  number: 4821,
  clientName: 'Anna',
  amountGrosze: 10_000_000,
  date: '2026-12-31',
  time: '23:55',
  gift: false,
  status: 'waiting',
};
const paid = { ...order, status: 'paid' } as const;
const api = new BusinessApi('', { get: jest.fn<() => Promise<null>>(), set: async () => {} });
const common = { api, salon, t, w, locale: 'pl' } as const;
let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  mockWidth = 320;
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

const shows = (text: string) => [...controls].some((c) => c.children === text);
const takeButtons = () => [...controls].filter((c) => c.label === w.take);
async function list(orders: GiftVoucherOrder[], count: number) {
  const onPay = jest.fn();
  await act(async () =>
    root.render(
      createElement(WaitingOrders, {
        w,
        locale: 'pl',
        currency: salon.currency,
        today: order.date,
        orders,
        count,
        onPay,
      }),
    ),
  );
  return onPay;
}

it.each([
  { count: 0, shown: '0' },
  { count: 3, shown: '0 / 3' },
])('shows an empty result without an error for $count waiting orders', async ({ count, shown }) => {
  await list([], count);
  expect(shows(fill(w.waiting, { n: shown }))).toBe(true);
  expect(shows(w.ordersFailed)).toBe(false);
  expect(takeButtons()).toHaveLength(0);
});

const unknownStatus = 'processing' as GiftVoucherOrder['status'];
it('warns about an unknown status and opens only the waiting order', async () => {
  const other = { ...order, id: 'b', number: 4822, clientName: 'Ewa', status: unknownStatus };
  const onPay = await list([other, order], 2);
  expect(shows(w.ordersFailed)).toBe(true);
  expect(shows(fill(w.waiting, { n: '1 / 2' }))).toBe(true);
  expect(takeButtons()).toHaveLength(1);
  takeButtons()[0]!.onPress!();
  expect(onPay.mock.calls).toEqual([[order]]);
});

async function payment() {
  const onDone = jest.fn();
  await act(async () =>
    root.render(createElement(VoucherPayment, { ...common, order, onDone, onBack: jest.fn() })),
  );
  return onDone;
}
async function press(label: string) {
  const button = [...controls].find((c) => (c.label ?? c.accessibilityLabel) === label);
  await act(async () => button!.onPress!());
}

it('keeps an unknown payment status unconfirmed until a retry returns paid', async () => {
  const pay = jest
    .spyOn(api, 'payVoucherOrder')
    .mockResolvedValueOnce({ ...order, status: unknownStatus })
    .mockResolvedValueOnce(paid);
  const done = await payment();
  const submit = fill(w.paid, {
    amount: voucherMoney(order.amountGrosze, salon.currency, common.locale),
  });
  await press(t.visit.paymentMethods.blik);
  await press(submit);
  expect(shows(w.notConfirmed)).toBe(true);
  expect(done).not.toHaveBeenCalled();
  await press(submit);
  expect(pay).toHaveBeenCalledTimes(2);
  expect(pay.mock.calls[1]).toEqual(pay.mock.calls[0]);
  expect(shows(w.notConfirmed)).toBe(false);
  expect(done.mock.calls).toEqual([[true]]);
});

it('stacks payment methods and allows line breaks at 320 px with normal text, then adapts on resize', async () => {
  const direction = () =>
    [...controls].find((c) => c.accessibilityRole === 'radiogroup')!.style?.flexDirection ??
    'column';
  await payment();
  expect(direction()).toBe('column');
  expect(shows('100\u00a0\u200b000 zł')).toBe(true);
  mockWidth = 390;
  await payment();
  expect(direction()).toBe('row');
  expect(shows(voucherMoney(order.amountGrosze, salon.currency, common.locale))).toBe(true);
});
