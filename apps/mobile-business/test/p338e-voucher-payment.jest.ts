import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type GiftVoucherOrder } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { orderWords, voucherMoney } from '../src/voucherOrders';
import { VoucherPayment } from '../src/screens/VoucherOrdersSection';

type Control = {
  label?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  busy?: boolean;
  children?: ReactNode;
  onPress?: () => void;
};
const controls = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    if (!props.onPress) return;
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
async function press(label: string) {
  const control = [...controls].find((c) => (c.label ?? c.accessibilityLabel) === label);
  if (!control?.onPress || control.busy || control.disabled)
    throw new Error('Unavailable: ' + label);
  await act(async () => control.onPress!());
}

const submit = fill(w.paid, {
  amount: voucherMoney(order.amountGrosze, salon.currency, common.locale),
});

it.each(['cash', 'card'] as const)('retries a lost cash payment using %s', async (method) => {
  const pay = jest
    .spyOn(api, 'payVoucherOrder')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(paid);
  const onDone = jest.fn();
  await act(async () =>
    root.render(createElement(VoucherPayment, { ...common, order, onDone, onBack: jest.fn() })),
  );
  await press(t.visit.paymentMethods.cash);
  await press(submit);
  const target = [salon.orgId, salon.locationId, order.id];
  expect(pay.mock.calls).toEqual([[...target, 'cash', expect.stringMatching(/\S/)]]);
  const key = pay.mock.calls[0]![4];
  expect(onDone).not.toHaveBeenCalled();

  if (method === 'card') await press(t.visit.paymentMethods.card);
  await press(submit);
  expect(pay.mock.calls).toEqual([
    [...target, 'cash', key],
    [...target, method, method === 'cash' ? key : expect.stringMatching(/\S/)],
  ]);
  if (method === 'card') expect(pay.mock.calls[1]![4]).not.toBe(key);
  expect(onDone.mock.calls).toEqual([[true]]);
});
