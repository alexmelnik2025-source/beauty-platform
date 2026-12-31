import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode, useLayoutEffect } from 'react';
import { type AppointmentDetail, type BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { VisitCouponsSection } from '../src/screens/VisitCouponsSection';
import { RebookOfferSection } from '../src/screens/RebookOfferSection';
import { mayUseCoupons } from '../src/visitCoupons';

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
const press = (label: string) =>
  act(async () => [...controls].find((c) => c.onPress && c.label === label)!.onPress!());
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
it('requires a customer id before offering discounts', () => {
  expect(
    mayUseCoupons(
      {
        ...visit,
        status: 'confirmed',
        paidAt: null,
        customer: { id: '  ' } as AppointmentDetail['customer'],
      },
      true,
    ),
  ).toBe(false);
});
const tier = {
  name: 'Gold',
  discountPercent: 10,
  discountGrosze: 900,
  applied: false,
  problem: null,
};
it.each([
  { ...offers, available: [{ ...coupon, problem: '' }] },
  { ...offers, available: [{ ...coupon, problem: 'constructor' }] },
  { ...offers, tier: { ...tier, problem: ' ' } },
  { ...offers, tier: { ...tier, discountPercent: 101 } },
  { ...offers, tier: { ...tier, discountPercent: 0.5 } },
])('retries invalid offers without enabling a discount %j', async (bad) => {
  const visitCoupons = jest
    .fn<() => Promise<unknown>>()
    .mockResolvedValueOnce(bad)
    .mockResolvedValue({ tier: null, applied: [], available: [] });
  await coupons({ visitCoupons });
  expect([...controls].find((x) => x.label === t.day.refresh)?.a11yLabel).toBe(
    t.day.refresh + ': ' + c.title,
  );
  expect(shown(c.useCode)).toBe(false);
  await press(t.day.refresh);
  expect(controls.size).toBe(0);
});
it('checks an old receipt once even after a double press', async () => {
  const onVisit = jest.fn();
  const applyVisitCoupon = jest.fn(async () => visit);
  const next = { ...visit, version: 2, discountGrosze: 500 };
  const appointment = jest.fn(async () => next);
  await coupons({ visitCoupons: async () => offers, applyVisitCoupon, appointment }, onVisit);
  const action = [...controls].find(
    (x) => x.a11yLabel === c.useOne.replace('{code}', coupon.code),
  )!.onPress!;
  await act(async () => {
    action();
    action();
  });
  expect(applyVisitCoupon).toHaveBeenCalledTimes(1);
  expect(onVisit.mock.calls).toEqual([[next]]);
  expect(appointment).toHaveBeenCalledTimes(1);
});
it('waits for the pending send before offering rebooking on a reopened visit', async () => {
  const words = t.visit.rebookOffer;
  const available = { enabled: true, available: true, sentAt: null };
  const sent = { ...available, sentAt: '2026-12-31T06:25:00Z' };
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let delivered = false;
  const rebookOffer = jest.fn(async () => (delivered ? sent : available));
  const sendRebookOffer = jest.fn(async () => {
    await pending;
    delivered = true;
    return sent;
  });
  const api = { rebookOffer, sendRebookOffer } as unknown as BusinessApi;
  const card = createElement(RebookOfferSection, {
    api,
    t,
    id: visit.id,
    orgId: 'o',
    locationId: 'l',
  });
  await act(async () => root.render(card));
  act(() => {
    void [...controls].find((x) => x.label === words.send)!.onPress!();
  });
  await act(async () => root.render(null));
  await act(async () => root.render(card));
  expect(shown(words.send)).toBe(false);
  expect(rebookOffer).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect([...controls].some((x) => x.children === words.sent)).toBe(true);
  expect(sendRebookOffer).toHaveBeenCalledTimes(1);
});
