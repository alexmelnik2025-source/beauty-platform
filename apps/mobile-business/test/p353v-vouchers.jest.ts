import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode, useLayoutEffect } from 'react';
import { type BusinessApi } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { formatPrice } from '../src/day';
import { WaitingOrders } from '../src/screens/VoucherOrdersSection';
import { orderWords } from '../src/voucherOrders';
import { VisitVoucherSection } from '../src/screens/VisitVoucherSection';

type Control = {
  label?: string;
  accessibilityHint?: string;
  testID?: string;
  role?: string;
  value?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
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
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: ({ children }: Control) => children,
  Text: MockControl,
  TextInput: MockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  BusinessNetworkContext: jest.requireActual<typeof import('react')>('react').createContext(null),
  Card: ({ children }: Control) => children,
  Button: MockControl,
  ErrorText: MockControl,
}));

const t = DICTIONARIES.pl;
const v = t.vouchers;

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(async () => {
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
});
const button = (label: string) => [...controls].find((c) => c.label === label)!.onPress!;
const field = (label: string) => [...controls].find((c) => c.accessibilityLabel === label)!;
const input = (label: string, value: string) => act(async () => field(label).onChangeText!(value));
const money = (amount: number) => formatPrice(amount, 'PLN', 'pl');
const empty = { payments: [], totalGrosze: 0 };
const voucher = { id: 'card', status: 'active', amountGrosze: 5000, balanceGrosze: 5000 };

it.each<[number, string]>([
  [0, '0'],
  [3, '0 / 3'],
])('shows a valid empty result among %i waiting orders', async (count, n) => {
  const w = orderWords.pl;
  await act(async () =>
    root.render(
      createElement(WaitingOrders, {
        orders: [],
        count,
        today: '2027-01-01',
        currency: 'PLN',
        locale: 'pl',
        w,
        onPay: jest.fn(),
      }),
    ),
  );
  expect([...controls]).toContainEqual(
    expect.objectContaining({ role: 'heading', children: fill(w.waiting, { n }) }),
  );
  expect([...controls].some((c) => c.children === w.ordersFailed || c.label === w.take)).toBe(
    false,
  );
});

async function openVisit() {
  const api = {
    visitVoucherPayments: jest.fn<() => Promise<unknown>>().mockResolvedValue(empty),
    giftVoucherByCode: jest.fn<() => Promise<unknown>>().mockResolvedValue({ voucher, uses: [] }),
    redeemGiftVoucher: jest.fn(async () => ({
      voucher: { ...voucher, balanceGrosze: 0, status: 'used' },
    })),
  };
  const onTotal = jest.fn();
  await act(async () =>
    root.render(
      createElement(VisitVoucherSection, {
        api: api as unknown as BusinessApi,
        t,
        locale: 'pl',
        salon: {
          orgId: 'o',
          orgName: 'Org',
          locationId: 'l',
          locationName: 'Salon',
          city: '',
          role: 'owner',
          currency: 'PLN',
        },
        appointmentId: 'visit',
        serviceName: 'Cut',
        toPayGrosze: 5001,
        onTotal,
      }),
    ),
  );
  await act(button(v.visitOpen));
  await input(v.code, 'ABCD2345');
  await input(v.payAmount, '50');
  return { ...api, onTotal };
}

it('spends the voucher once on two taps and leaves one grosz for the next payment', async () => {
  const api = await openVisit();
  expect([...controls].some((c) => c.children === v.noUses)).toBe(true);
  api.visitVoucherPayments.mockResolvedValue({
    totalGrosze: 5000,
    payments: [{ id: 'p', code: 'ABCD2345', amountGrosze: 5000 }],
  });
  const pay = button(v.pay);
  await act(async () => {
    await Promise.all([pay(), pay()]);
  });
  expect(api.giftVoucherByCode).toHaveBeenCalledTimes(1);
  expect(api.redeemGiftVoucher).toHaveBeenCalledTimes(1);
  expect(api.redeemGiftVoucher).toHaveBeenCalledWith(
    'o',
    'l',
    'card',
    5000,
    'Cut',
    'visit',
    expect.any(String),
  );
  expect(api.onTotal).toHaveBeenLastCalledWith(5000);
  expect([...controls].find((c) => c.role === 'status')?.children).toBe(
    fill(v.paid, { amount: money(5000), left: money(0) }),
  );
  expect([...controls].find((c) => c.testID === 'visit-voucher-left')?.children).toBe(
    fill(v.visitLeft, { amount: money(1) }),
  );
  await act(button(v.visitOpen));
  expect(field(v.payAmount).value).toBe('0,01');
  await input(v.code, 'EFGH2345');
  await input(v.payAmount, '0,02');
  await act(button(v.pay));
  expect(field(v.payAmount).accessibilityHint).toBe(fill(v.visitLeft, { amount: money(1) }));
  expect(api.giftVoucherByCode).toHaveBeenCalledTimes(1);
});

it.each<[string, number, string, string]>([
  ['expired', 5000, v.code, v.errorExpired],
  ['used', 0, v.code, v.statusUsed],
  ['active', 0, v.payAmount, v.errorBalance],
])(
  'explains a blocked %s voucher at the relevant field',
  async (status, balanceGrosze, label, message) => {
    const api = await openVisit();
    api.giftVoucherByCode.mockResolvedValue({ voucher: { ...voucher, status, balanceGrosze } });
    await act(button(v.pay));
    expect(field(label).accessibilityHint).toContain(message);
    expect(api.redeemGiftVoucher).not.toHaveBeenCalled();
  },
);

it.each([
  { id: 'card', status: 'active' },
  { id: 'card', balanceGrosze: 5000 },
  { ...voucher, balanceGrosze: 5000.5 },
])('rejects an incomplete lookup %j and allows a fresh lookup', async (incomplete) => {
  const api = await openVisit();
  api.giftVoucherByCode.mockResolvedValueOnce({ voucher: incomplete });
  await act(button(v.pay));
  expect(api.redeemGiftVoucher).not.toHaveBeenCalled();
  expect(field(v.code).accessibilityHint).toBeTruthy();
  expect(field(v.payAmount).value).toBe('50');
  await act(button(v.pay));
  expect(api.redeemGiftVoucher).toHaveBeenCalledTimes(1);
});

it('ignores a valid lookup that arrives after leaving the visit', async () => {
  const api = await openVisit();
  let finish!: () => void;
  api.giftVoucherByCode.mockReturnValue(
    new Promise((resolve) => {
      finish = () => resolve({ voucher });
    }),
  );
  await act(async () => {
    void button(v.pay)();
  });
  expect(api.giftVoucherByCode).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  await act(async () => finish());
  expect(api.redeemGiftVoucher).not.toHaveBeenCalled();
});
