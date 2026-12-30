import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode, useLayoutEffect } from 'react';
import { type AppointmentDetail, type BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { OfflineError } from '../src/network';
import { VisitCouponsSection } from '../src/screens/VisitCouponsSection';
import { VisitVoucherSection } from '../src/screens/VisitVoucherSection';

type Control = {
  label?: string;
  a11yLabel?: string;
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
const press = (label: string) =>
  act(async () => [...controls].find((c) => c.onPress && c.label === label)!.onPress!());
const input = (label: string, text: string) =>
  act(async () => [...controls].find((c) => c.accessibilityLabel === label)!.onChangeText!(text));
const shown = (label: string) => [...controls].some((c) => c.label === label);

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
const c = t.visit.coupons;
const common = () => ({
  t,
  locale: 'pl' as const,
  salon: {
    orgId: 'o',
    orgName: 'Org',
    locationId: 'l',
    locationName: 'Salon',
    city: '',
    role: 'owner' as const,
    currency: 'PLN',
  },
});
const coupon = {
  id: 'one',
  name: 'W'.repeat(60),
  code: 'W'.repeat(20),
  discountGrosze: null,
  problem: null,
};
const offers = { tier: null, applied: [], available: [coupon] };
const visit = {
  id: 'visit',
  version: 1,
  priceGrosze: 9000,
  discountGrosze: 0,
} as AppointmentDetail;
async function coupons(api: object, onVisit = jest.fn()) {
  await act(async () =>
    root.render(
      createElement(VisitCouponsSection, { ...common(), api: api as BusinessApi, visit, onVisit }),
    ),
  );
}
async function vouchers(api: object, onTotal = jest.fn()) {
  await act(async () =>
    root.render(
      createElement(VisitVoucherSection, {
        ...common(),
        api: api as BusinessApi,
        appointmentId: visit.id,
        toPayGrosze: 9000,
        serviceName: 'Cut',
        onTotal,
      }),
    ),
  );
}
it.each([
  {},
  { ...offers, available: [null] },
  { ...offers, available: [{ ...coupon, discountGrosze: undefined }] },
])('retries malformed offers %j and accepts a hidden discount', async (bad) => {
  const visitCoupons = jest
    .fn<() => Promise<unknown>>()
    .mockResolvedValueOnce(bad)
    .mockResolvedValue(offers);
  await coupons({ visitCoupons });
  expect(shown(t.day.refresh)).toBe(true);
  await press(t.day.refresh);
  expect(shown(c.useCode)).toBe(true);
  expect(visitCoupons).toHaveBeenCalledTimes(2);
});
it('checks the visit after a partial coupon receipt without repeating the write', async () => {
  const onVisit = jest.fn();
  const applyVisitCoupon = jest.fn(async () => ({}));
  const next = { ...visit, version: 2, discountGrosze: 500 };
  const visitCoupons = jest
    .fn<() => Promise<unknown>>()
    .mockResolvedValueOnce(offers)
    .mockResolvedValue({ ...offers, available: [], applied: [coupon] });
  await coupons({ visitCoupons, applyVisitCoupon, appointment: async () => next }, onVisit);
  await input(c.code, coupon.code);
  await press(c.useCode);
  expect(onVisit).toHaveBeenCalledWith(next);
  expect(onVisit).toHaveBeenCalledTimes(1);
  expect(applyVisitCoupon).toHaveBeenCalledTimes(1);
});
const empty = { payments: [], totalGrosze: 0 };
it.each([{ payments: [] }, { totalGrosze: 0 }, { ...empty, payments: [null] }])(
  'does not publish an invalid payment history %j or cache it on retry',
  async (bad) => {
    const onTotal = jest.fn();
    const visitVoucherPayments = jest
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce(bad)
      .mockResolvedValue(empty);
    await vouchers({ visitVoucherPayments }, onTotal);
    expect(onTotal).not.toHaveBeenCalled();
    expect(shown(t.day.refresh)).toBe(true);
    await press(t.day.refresh);
    expect(onTotal).toHaveBeenCalledWith(0);
    expect(shown(v.visitOpen)).toBe(true);
  },
);
const lookup = { voucher: { id: 'voucher', balanceGrosze: 5000, status: 'active' }, uses: [] };
it('keeps the typed amount and key after an incomplete receipt and rejects a missing voucher id', async () => {
  const giftVoucherByCode = jest
    .fn<() => Promise<unknown>>()
    .mockResolvedValueOnce({ voucher: {} })
    .mockResolvedValue(lookup);
  const redeemGiftVoucher = jest.fn(async (..._args: unknown[]) => ({ voucher: {} }));
  await vouchers({ visitVoucherPayments: async () => empty, giftVoucherByCode, redeemGiftVoucher });
  await press(v.visitOpen);
  await input(v.code, 'ABCD2345');
  await input(v.payAmount, '12,50');
  await press(v.pay);
  expect(redeemGiftVoucher).not.toHaveBeenCalled();
  await press(v.pay);
  expect([...controls].find((x) => x.accessibilityLabel === v.payAmount)?.value).toBe('12,50');
  await press(v.pay);
  const calls = redeemGiftVoucher.mock.calls;
  expect(calls).toHaveLength(2);
  expect(calls[0]?.[3]).toBe(1250);
  expect(calls[0]?.[6]).toBeTruthy();
  expect(calls[1]).toEqual(calls[0]);
});

it('waits for a complete history before confirming a payment and never resends it on refresh', async () => {
  const payment = { id: 'p', voucherId: 'voucher', code: 'ABCD2345', amountGrosze: 1250 };
  const visitVoucherPayments = jest
    .fn<() => Promise<unknown>>()
    .mockResolvedValueOnce(empty)
    .mockResolvedValueOnce({ payments: [payment] })
    .mockResolvedValue({ payments: [payment], totalGrosze: 1250 });
  const redeemGiftVoucher = jest.fn(async () => ({}));
  const onTotal = jest.fn();
  await vouchers(
    { visitVoucherPayments, giftVoucherByCode: async () => lookup, redeemGiftVoucher },
    onTotal,
  );
  await press(v.visitOpen);
  await input(v.code, 'ABCD2345');
  await input(v.payAmount, '12,50');
  const pay = [...controls].find((x) => x.label === v.pay)!.onPress!;
  await act(async () => {
    await Promise.all([pay(), pay()]);
  });
  expect(shown(t.day.refresh)).toBe(true);
  expect(onTotal.mock.calls).toEqual([[0]]);
  await press(t.day.refresh);
  expect(shown(v.visitOpen)).toBe(true);
  expect(onTotal.mock.calls).toEqual([[0], [1250]]);
  expect(redeemGiftVoucher).toHaveBeenCalledTimes(1);
});

it('does not send a payment with an unreadable prior use', async () => {
  const redeemGiftVoucher = jest.fn(async () => ({}));
  await vouchers({
    visitVoucherPayments: async () => empty,
    giftVoucherByCode: async () => ({ ...lookup, uses: [null] }),
    redeemGiftVoucher,
  });
  await press(v.visitOpen);
  await input(v.code, 'ABCD2345');
  await input(v.payAmount, '12,50');
  await press(v.pay);
  expect(redeemGiftVoucher).not.toHaveBeenCalled();
});

it('labels the offline retry with its section and keeps it available at 320 px', async () => {
  const visitVoucherPayments = jest
    .fn<() => Promise<unknown>>()
    .mockRejectedValueOnce(new OfflineError())
    .mockResolvedValue(empty);
  await vouchers({ visitVoucherPayments });
  // The offline banner already says it: the section adds only its own retry.
  expect([...controls].some((control) => control.children === t.error.network)).toBe(false);
  expect([...controls].find((control) => control.label === t.day.refresh)?.a11yLabel).toBe(
    `${t.day.refresh}: ${v.title}`,
  );
  await press(t.day.refresh);
  expect(shown(v.visitOpen)).toBe(true);
});
