import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, Fragment, createElement, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, BusinessApi, type GiftVoucherOrder } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { payableOrder, voucherMoney, orderWords } from '../src/voucherOrders';
import { VoucherPayment, WaitingOrders } from '../src/screens/VoucherOrdersSection';

type Control = {
  label?: string;
  accessibilityRole?: string;
  accessibilityState?: { checked: boolean; disabled: boolean };
  style?: { flexDirection?: string };
  accessibilityLabel?: string;
  a11yLabel?: string;
  children?: ReactNode;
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
function MockGroup(props: Control) {
  return createElement(Fragment, null, createElement(MockControl, props), props.children);
}
jest.mock('react-native', () => ({
  StyleSheet: { create: (s: unknown) => s },
  Platform: { OS: 'ios' },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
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
  jest.restoreAllMocks();
});
const press = (prefix: string) =>
  [...controls].find((c) => (c.label ?? c.accessibilityLabel)?.startsWith(prefix))!.onPress!;
async function payment() {
  const onDone = jest.fn();
  await act(async () =>
    root.render(createElement(VoucherPayment, { ...common, order, onDone, onBack: jest.fn() })),
  );
  await act(async () => press(t.visit.paymentMethods.cash)());
  return onDone;
}
const confirm = () => press('Zapłacono');
it.each([
  null,
  {},
  { ...paid, number: undefined },
  { ...paid, number: order.number + 1 },
  { ...paid, amountGrosze: order.amountGrosze - 1 },
  new Error('offline'),
])('retries an unconfirmed reply %j once with the same payment key', async (reply) => {
  const pay = jest.spyOn(api, 'payVoucherOrder').mockResolvedValue(paid);
  if (reply instanceof Error) pay.mockRejectedValueOnce(reply);
  else pay.mockResolvedValueOnce(reply as GiftVoucherOrder);
  const done = await payment();
  await act(async () => confirm()());
  expect(done).not.toHaveBeenCalled();
  expect([...controls].some((c) => c.children === w.notConfirmed)).toBe(true);
  const retry = confirm();
  await act(async () => {
    retry();
    retry();
  });
  expect(pay).toHaveBeenCalledTimes(2);
  expect(pay.mock.calls[0]).toEqual(['org', 'loc', order.id, 'cash', expect.any(String)]);
  expect(pay.mock.calls[1]).toEqual(pay.mock.calls[0]);
  expect(done).toHaveBeenCalledTimes(1);
  expect(done).toHaveBeenCalledWith(true);
});

it.each(['paid', 'cancelled'])('ignores a late %s result after leaving payment', async (status) => {
  let finish!: () => void;
  jest.spyOn(api, 'payVoucherOrder').mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        finish = () =>
          status === 'paid'
            ? resolve(paid)
            : reject(new ApiError(409, 'closed', 'VOUCHER_ORDER_CANCELLED'));
      }),
  );
  const done = await payment();
  await act(async () => {
    confirm()();
  });
  await act(async () => root.render(null));
  await act(async () => finish());
  expect(done).not.toHaveBeenCalled();
});

it('stacks labelled methods and lets the largest amount wrap at 320 px and 200% text', async () => {
  await payment();
  const group = [...controls].find((c) => c.accessibilityRole === 'radiogroup')!;
  expect(group.accessibilityLabel).toBe(w.method);
  expect(group.style?.flexDirection ?? 'column').toBe('column');
  const radios = [...controls].filter((c) => c.accessibilityRole === 'radio');
  expect(radios.map((c) => c.accessibilityLabel)).toEqual(
    (['cash', 'card', 'blik'] as const).map((k) => t.visit.paymentMethods[k]),
  );
  expect(radios.map((c) => c.accessibilityState?.checked)).toEqual([true, false, false]);
  expect([...controls].some((c) => c.children === '100\u00a0\u200b000 zł')).toBe(true);
});

async function list(orders: GiftVoucherOrder[]) {
  await act(async () =>
    root.render(
      createElement(WaitingOrders, {
        ...common,
        orders,
        count: 2,
        today: '2026-12-31',
        currency: 'PLN',
        onPay: jest.fn(),
      }),
    ),
  );
  return [...controls].filter((c) => c.label === w.take);
}
it('offers no payment for an absent order list', async () => {
  expect(await list(null as unknown as GiftVoucherOrder[])).toHaveLength(0);
  expect([...controls].some((c) => c.children === w.ordersFailed)).toBe(true);
});
it('distinguishes unnamed orders by number for screen readers', async () => {
  const first = { ...order, clientName: '' };
  const buttons = await list([first, { ...first, id: 'b', number: 4822 }]);
  expect(buttons.map((b) => b.a11yLabel)).toEqual(
    [4821, 4822].map(
      (n) => w.take + ': ' + w.item + ', ' + w.client + ', 100\u00a0000\u00a0zł, № ' + n,
    ),
  );
});
it('preserves grosze in display and accepts only whole order amounts within the server limits', () => {
  expect(voucherMoney(10001, 'PLN', 'pl')).toBe('100,01\u00a0zł');
  expect(
    [99, 100, 101, 9999999, 10000000, 10000100].map((amountGrosze) =>
      payableOrder({ ...order, amountGrosze }),
    ),
  ).toEqual([false, true, false, false, true, false]);
});
