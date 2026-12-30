import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type GiftVoucherOrder } from '../src/api';
import { splitVoucher } from '../src/checkout';
import { DICTIONARIES } from '../src/i18n';
import { findOrders, orderDone, orderLine, orderWords } from '../src/voucherOrders';
import { VoucherPayment, VoucherSelling, WaitingOrders } from '../src/screens/VoucherOrdersSection';
import { VoucherSplit } from '../src/screens/VoucherSplit';

type Control = {
  label?: string;
  accessibilityLabel?: string;
  a11yLabel?: string;
  children?: ReactNode;
  onPress?: () => void;
  onValueChange?: () => void;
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
  StyleSheet: { create: (s: unknown) => s },
  Platform: { OS: 'ios' },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: MockGroup,
  Text: MockControl,
  Switch: MockControl,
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
jest.mock('../src/screens/TillCloseSection', () => ({}));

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
  amountGrosze: 10000,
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
it('records only one payment and completion for two taps in one render', async () => {
  const pay = jest.spyOn(api, 'payVoucherOrder').mockResolvedValue(paid);
  const done = await payment();
  const tap = press('Zapłacono');
  await act(async () => {
    tap();
    tap();
  });
  expect(pay).toHaveBeenCalledTimes(1);
  expect(done).toHaveBeenCalledTimes(1);
  expect(done).toHaveBeenCalledWith(true);
});
it.each([
  null,
  {},
  order,
  { ...paid, id: 'other' },
  { ...paid, amountGrosze: 20000 },
  new Error('offline'),
])('keeps the original key after an uncertain payment %j', async (reply) => {
  const pay = jest.spyOn(api, 'payVoucherOrder').mockResolvedValue(paid);
  if (reply instanceof Error) pay.mockRejectedValueOnce(reply);
  else pay.mockResolvedValueOnce(reply as GiftVoucherOrder);
  const done = await payment();
  await act(async () => press('Zapłacono')());
  expect(done).not.toHaveBeenCalled();
  expect([...controls].some((c) => c.children === w.notConfirmed)).toBe(true);
  await act(async () => press('Zapłacono')());
  expect(pay.mock.calls[1]).toEqual(pay.mock.calls[0]);
  expect(done).toHaveBeenCalledWith(true);
});
it('sends one settings update for two immediate switch events', async () => {
  const settings = { enabled: false, presetsGrosze: [10000], minGrosze: 100, maxGrosze: 20000 };
  jest.spyOn(api, 'voucherSettings').mockResolvedValue(settings);
  const save = jest
    .spyOn(api, 'saveVoucherSettings')
    .mockResolvedValue({ ...settings, enabled: true });
  await act(async () => root.render(createElement(VoucherSelling, common)));
  const toggle = [...controls].find((c) => c.onValueChange)!.onValueChange!;
  await act(async () => {
    toggle();
    toggle();
  });
  expect(save).toHaveBeenCalledTimes(1);
});
it('keeps valid search results beside broken rows', () => {
  expect(
    findOrders([null, { clientName: 42 }, order] as unknown as GiftVoucherOrder[], 'anna'),
  ).toEqual([order]);
});
it('does not infer a recipient or expose missing values', () => {
  const partial = { number: 4821 } as GiftVoucherOrder;
  expect(orderLine(partial, '2027-01-01', w)).toBe('№ 4821');
  expect(orderDone({ ...order, clientName: '' }, 'PLN', 'pl', w)).toContain(w.client);
});
it('offers only identifiable waiting orders with valid amounts', async () => {
  const orders = [
    { id: '' },
    { number: undefined },
    { amountGrosze: undefined },
    { amountGrosze: 0 },
    { amountGrosze: 101 },
    { status: 'paid' },
    { clientName: '' },
  ].map((p, i) => ({ ...order, id: String(i), ...p })) as GiftVoucherOrder[];
  await act(async () =>
    root.render(
      createElement(WaitingOrders, {
        ...common,
        orders,
        count: orders.length,
        today: '2027-01-01',
        currency: 'PLN',
        onPay: jest.fn(),
      }),
    ),
  );
  const buttons = [...controls].filter((c) => c.label === w.take);
  expect(buttons).toHaveLength(1);
  expect(buttons[0]?.a11yLabel).toContain(w.client);
  expect([...controls].some((c) => c.children === w.ordersFailed)).toBe(true);
});
it.each<[number, number, number, number, number, string]>([
  [100, 0, 0, 0, 0, '1'],
  [100, 100, 100, 100, 0, '0'],
  [101, 100, 100, 100, 0, '0,01'],
  [99, 100, 100, 99, 1, '0,01'],
  [101, 100, 102, 100, 2, '0,02'],
])(
  'shows exact change or top-up for %i / %i / %i',
  async (balanceGrosze, due, total, voucher, rest, display) => {
    const split = splitVoucher(balanceGrosze, due, total);
    expect(split).toEqual({ voucher, rest });
    await act(async () =>
      root.render(
        createElement(VoucherSplit, {
          t,
          locale: 'pl',
          currency: 'PLN',
          balanceGrosze,
          split,
          setMethod: jest.fn(),
          disabled: false,
        }),
      ),
    );
    const methods = [...controls].filter((c) => c.onPress);
    expect(methods).toHaveLength(rest ? 3 : 0);
    if (rest)
      expect(methods.map((c) => c.accessibilityLabel)).toEqual(
        Object.values(t.checkout.restBy).map((name) => 'Dopłata ' + display + '\u00a0zł: ' + name),
      );
    else {
      const line = [...controls].at(-1)!.children as ReactNode[];
      expect(line).toContainEqual(
        expect.objectContaining({
          props: expect.objectContaining({ children: display + '\u00a0zł' }),
        }),
      );
    }
  },
);
it('offers a retry instead of a switch for incomplete settings', async () => {
  jest
    .spyOn(api, 'voucherSettings')
    .mockResolvedValueOnce(null as unknown as Awaited<ReturnType<BusinessApi['voucherSettings']>>)
    .mockResolvedValueOnce({
      enabled: true,
      minGrosze: 100,
      maxGrosze: 20000,
      presetsGrosze: [10000],
    });
  await act(async () => root.render(createElement(VoucherSelling, common)));
  await act(async () => press(w.sellInApp)());
  expect([...controls].some((c) => c.onValueChange)).toBe(true);
});

it('keeps the previous settings and allows retry after an incomplete save response', async () => {
  const settings = { enabled: false, presetsGrosze: [10000], minGrosze: 100, maxGrosze: 20000 };
  jest.spyOn(api, 'voucherSettings').mockResolvedValue(settings);
  const save = jest
    .spyOn(api, 'saveVoucherSettings')
    .mockResolvedValueOnce({ enabled: true } as typeof settings)
    .mockResolvedValueOnce({ ...settings, enabled: true });
  await act(async () => root.render(createElement(VoucherSelling, common)));
  const toggle = () => [...controls].find((c) => c.onValueChange)!.onValueChange!();
  await act(async () => toggle());
  expect([...controls].some((c) => c.children === t.error.generic)).toBe(true);
  await act(async () => toggle());
  expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
  expect([...controls].some((c) => c.children === t.error.generic)).toBe(false);
});
