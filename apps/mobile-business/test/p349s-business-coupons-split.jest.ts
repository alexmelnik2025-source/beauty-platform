import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, isValidElement, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type AppointmentDetail, type VisitVoucherBalance } from '../src/api';
import { splitVoucher, visitMoney } from '../src/checkout';
import { DICTIONARIES, fill } from '../src/i18n';
import { VisitCouponsSection } from '../src/screens/VisitCouponsSection';
import { useVoucherBalance, VoucherSplit } from '../src/screens/VoucherSplit';

type Control = {
  children?: ReactNode;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityLiveRegion?: string;
  role?: string;
  numberOfLines?: number;
  onPress?: () => void;
};
const mounted = new Set<Control>();
function useMounted(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
}
function MockControl(props: Control) {
  useMounted(props);
  return null;
}
function MockView(props: Control) {
  useMounted(props);
  return props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: {
    ...jest.requireActual<typeof import('react-native')>('react-native-web').Platform,
    OS: 'android',
  },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: MockView,
  Text: MockControl,
  TextInput: MockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: Control) => children,
  Button: MockControl,
  Pressable: MockControl,
  ErrorText: MockControl,
}));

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
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const render = (node: ReactNode) => act(async () => root.render(node));
const t = DICTIONARIES.pl;
const c = t.visit.coupons;
const salon = () => ({
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'owner' as const,
  currency: 'PLN',
});
const visit = {
  id: 'visit',
  version: 1,
  priceGrosze: 9000,
  discountGrosze: 0,
} as AppointmentDetail;
const empty = { tier: null, applied: [], available: [] };
const coupon = { id: 'one', name: 'Spring', code: 'SPRING', discountGrosze: 500, problem: null };
const offers = { ...empty, available: [coupon] };
function card(api: object, onVisit = jest.fn()) {
  return createElement(VisitCouponsSection, {
    api: api as BusinessApi,
    salon: salon(),
    visit,
    t,
    locale: 'pl',
    onVisit,
  });
}

it('reads again on reopening an unchanged visit after the client claimed a first coupon', async () => {
  const visitCoupons = jest
    .fn<() => Promise<unknown>>()
    .mockResolvedValueOnce(empty)
    .mockResolvedValue(offers);
  const section = card({ visitCoupons });
  await render(section);
  expect(visitCoupons).toHaveBeenCalledTimes(1);
  expect(mounted.size).toBe(0);
  await render(null);
  await render(section);
  expect(visitCoupons).toHaveBeenCalledTimes(2);
  expect([...mounted].find((x) => x.accessibilityLabel === c.code)).toMatchObject({
    numberOfLines: undefined,
  });
  expect([...mounted].some((x) => x.a11yLabel === fill(c.useOne, { code: coupon.code }))).toBe(
    true,
  );
});

it('blocks a valid offer beside an incomplete tier and coalesces two retry taps', async () => {
  const visitCoupons = jest
    .fn<() => Promise<unknown>>()
    .mockResolvedValueOnce({
      ...offers,
      tier: { name: 'Gold', applied: false, discountPercent: 5, problem: null },
    })
    .mockResolvedValue(empty);
  await render(card({ visitCoupons }));
  const retry = [...mounted].find((x) => x.a11yLabel === `${t.day.refresh}: ${c.title}`)!;
  expect([...mounted].filter((x) => x.onPress)).toEqual([retry]);
  await act(async () => {
    retry.onPress!();
    retry.onPress!();
  });
  expect(visitCoupons).toHaveBeenCalledTimes(2);
  expect(mounted.size).toBe(0);
});

it('delivers a late coupon removal only to the reopened visit after a double tap', async () => {
  let finish!: (value: AppointmentDetail) => void;
  const removeVisitCoupon = jest.fn(
    () =>
      new Promise<AppointmentDetail>((resolve) => {
        finish = resolve;
      }),
  );
  const visitCoupons = jest
    .fn<() => Promise<unknown>>()
    .mockResolvedValueOnce({ ...empty, applied: [coupon] })
    .mockResolvedValue(empty);
  const onVisit = jest.fn();
  const section = card({ visitCoupons, removeVisitCoupon }, onVisit);
  await render(section);
  const remove = [...mounted].find(
    (x) => x.a11yLabel === fill(c.removeOne, { code: coupon.code }),
  )!.onPress!;
  await act(async () => {
    remove();
    remove();
  });
  expect(removeVisitCoupon).toHaveBeenCalledTimes(1);
  await render(null);
  const next = { ...visit, version: 2 };
  await act(async () => finish(next));
  expect(onVisit).not.toHaveBeenCalled();
  await render(section);
  expect(onVisit.mock.calls).toEqual([[next]]);
  expect(mounted.size).toBe(0);
});

function plain(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(plain).join('');
  if (isValidElement<Control>(node)) return plain(node.props.children);
  return String(node ?? '');
}
it('removes the tip top-up when a smaller tip fits and announces the exact amount left', async () => {
  const setMethod = jest.fn();
  const show = (total: number) =>
    render(
      createElement(VoucherSplit, {
        t,
        locale: 'pl',
        currency: 'PLN',
        balanceGrosze: 10001,
        split: splitVoucher(10001, 9000, total),
        method: 'card',
        setMethod,
        disabled: false,
      }),
    );
  const money = (n: number) => visitMoney(n, 'PLN', 'pl', true);
  const w = t.checkout;
  await show(10002);
  expect(
    [...mounted].some(
      (x) => x.accessibilityLabel === fill(w.topUp, { amount: money(1002) }) + ': ' + w.restBy.card,
    ),
  ).toBe(true);
  await show(9999);
  expect([...mounted].some((x) => x.onPress)).toBe(false);
  expect([...mounted].find((x) => x.role === 'status')?.accessibilityLiveRegion).toBe('polite');
  expect([...mounted].map((x) => plain(x.children))).toContain(
    fill(w.voucherTakes, { amount: money(9999), left: money(2) }),
  );
  expect(setMethod).not.toHaveBeenCalled();
});

it('drops a confirmed balance when the post-refusal reply omits the amount', async () => {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const read = jest
    .spyOn(api, 'visitVoucherBalance')
    .mockResolvedValueOnce({ status: 'active', balanceGrosze: 10001, validUntil: null })
    .mockResolvedValueOnce({ status: 'active', validUntil: null } as VisitVoucherBalance);
  const location = salon();
  let result!: ReturnType<typeof useVoucherBalance>;
  function Probe({ refusal }: { refusal?: Error }) {
    result = useVoucherBalance({
      api,
      salon: location,
      visitId: visit.id,
      code: 'ABCD1234',
      t,
      refusal,
    });
    return null;
  }
  await render(createElement(Probe, {}));
  expect(result).toEqual({ balanceGrosze: 10001 });
  await render(createElement(Probe, { refusal: new Error() }));
  expect(read).toHaveBeenCalledTimes(2);
  expect(result).toEqual({ error: t.error.generic });
});
