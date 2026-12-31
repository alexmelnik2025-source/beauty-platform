import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import { BusinessApi, type AppointmentDetail, type DaySettlement, type Shift } from '../src/api';
import { formatPrice } from '../src/day';
import { DICTIONARIES, fill } from '../src/i18n';
import { SettlementScreen } from '../src/screens/SettlementScreen';

// Keep React state and effects real. Register only mounted native controls and text.
type Control = {
  label?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { selected: boolean; disabled: boolean };
  style?: object[];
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
jest.mock('../src/screens/DaySummaryScreen', () => ({}));

function button(label: string) {
  const match = [...controls].find((c) => c.onPress && (c.label ?? c.accessibilityLabel) === label);
  if (!match) throw new Error('Missing button: ' + label);
  return match;
}
async function press(label: string, twice = false) {
  const target = button(label);
  expect(target.disabled || target.busy).toBeFalsy();
  await act(async () => {
    target.onPress!();
    if (twice) target.onPress!();
  });
}
const texts = () => [...controls].map((c) => c.children);
const t = DICTIONARIES.pl;
const date = '2026-12-31';
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'staff',
  currency: 'PLN',
} as const;
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
const common = { api, salon, t, locale: 'pl', timeZone: 'Europe/Warsaw' } as const;
const money = (grosze: number) => formatPrice(grosze, 'PLN', 'pl');
let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  jest.spyOn(api, 'shopOrders').mockResolvedValue({ currency: 'PLN', openCount: 0, orders: [] });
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

describe('SettlementScreen', () => {
  const shift: Shift = {
    id: 's',
    name: 'Ada',
    clients: 0,
    totalGrosze: 0,
    cashGrosze: 0,
    cardGrosze: 0,
    tipsOutGrosze: 0,
    missing: 0,
    settled: false,
    snapshot: 'v1',
    visits: [],
  };
  const day: DaySettlement = {
    date,
    controlled: true,
    scope: 'own',
    servicesGrosze: 0,
    productsGrosze: 0,
    staff: [shift],
  };
  const w = t.accounting;
  const open = (role: 'staff' | 'manager' = 'staff') =>
    act(async () =>
      root.render(
        createElement(SettlementScreen, {
          ...common,
          salon: { ...salon, role },
          date,
          onBack: jest.fn(),
        }),
      ),
    );

  it('distinguishes an empty shift from a day without a shift', async () => {
    jest.spyOn(api, 'settlement').mockResolvedValue(day);
    await open();
    expect(texts()).not.toContain(w.empty);
    expect(texts()).toContain(w.allMarked);
    expect(texts().filter((value) => value === money(0))).toHaveLength(3);
    expect(button(w.finish).disabled).toBe(false);
    expect([...controls].some((c) => c.accessibilityLabel === t.visit.paymentMethods.cash)).toBe(
      false,
    );
  });

  it('blocks a shift with negative sums, which the server never sends, without offering payment', async () => {
    const refunds = { ...shift, cashGrosze: -1203, cardGrosze: -401, totalGrosze: -1604 };
    jest
      .spyOn(api, 'settlement')
      .mockResolvedValue({ ...day, servicesGrosze: -1203, productsGrosze: -401, staff: [refunds] });
    await open();
    expect(texts()).toContain(t.error.network);
    expect(texts()).not.toContain(money(-1604));
    expect(texts()).not.toContain(money(0));
    expect([...controls].some((c) => c.label?.startsWith(t.checkout.settle))).toBe(false);
  });

  it('adds a reversed tip payout back to cash without recording a new tip or sale', async () => {
    jest
      .spyOn(api, 'settlement')
      .mockResolvedValue({ ...day, staff: [{ ...shift, tipsOutGrosze: -723 }] });
    await open();
    expect(texts()).toEqual(expect.arrayContaining([w.tips, w.mine, w.total]));
    expect(texts().filter((value) => value === money(723))).toHaveLength(2);
    expect(texts()).not.toContain(w.dayTips);
    expect(texts()).not.toContain(money(-723));
  });

  it('locks the old shift after a truncated refresh and submits only the recovered snapshot', async () => {
    const fresh = { ...shift, snapshot: 'v2', tipsOutGrosze: -55 };
    const request = jest
      .spyOn(api, 'settlement')
      .mockResolvedValueOnce(day)
      .mockResolvedValueOnce({
        ...day,
        staff: [{ ...fresh, tipsOutGrosze: undefined }],
      } as unknown as DaySettlement)
      .mockResolvedValueOnce({ ...day, staff: [fresh] })
      .mockResolvedValue({ ...day, staff: [{ ...fresh, settled: true }] });
    await open();
    await press(t.day.refresh);
    expect(texts()).toContain(t.error.network);
    expect(button(w.finish).disabled).toBe(true);
    await press(t.day.refresh);
    expect(texts()).not.toContain(t.error.network);
    await press(w.finish);
    expect(request.mock.calls.filter((call) => call[3])).toEqual([['org', 'loc', date, fresh]]);
    expect(button(w.finished).disabled).toBe(true);
  });

  const visit = {
    id: 'v',
    version: 7,
    time: '15:00',
    customer: 'Jan',
    completed: true,
    paid: false,
    marked: false,
    method: null,
    amountGrosze: 2501,
    dueGrosze: 2501,
    bonusGrosze: 0,
    voucherGrosze: 0,
    tipGrosze: 0,
    tipPaidOut: false,
  };
  const location: DaySettlement = {
    ...day,
    scope: 'location',
    countCash: false,
    staff: [{ ...shift, clients: 1, missing: 1, totalGrosze: 2501, visits: [visit] }],
  };
  const paid = {
    ...shift,
    clients: 1,
    cardGrosze: 2501,
    totalGrosze: 2501,
    snapshot: 'paid',
    visits: [{ ...visit, version: 8, paid: true, marked: true, method: 'card' as const }],
  };
  const updated = { ...location, servicesGrosze: 2501, staff: [paid] };
  async function coverLastVisit() {
    jest.spyOn(api, 'tillClose').mockResolvedValue({
      date,
      currency: 'PLN',
      controlled: false,
      expectedCashGrosze: 0,
      visitsCashGrosze: 0,
      visitsVoucherGrosze: 0,
      visitsProductsGrosze: 0,
      vouchersCashGrosze: 0,
      otherPayments: [],
      cashInGrosze: 0,
      cashOutGrosze: 0,
      movements: [],
      close: null,
      unclosedDay: null,
    });
    const checkout = jest.spyOn(api, 'checkout').mockResolvedValue({} as AppointmentDetail);
    await open('manager');
    await press(fill(w.cover, { name: shift.name }));
    await press(t.visit.paymentMethods.card);
    return checkout;
  }
  const pay = t.checkout.settle + ' · ' + money(2501);

  it('exposes full-width labelled methods at 320 px and 200% font and settles once on two taps', async () => {
    const request = jest
      .spyOn(api, 'settlement')
      .mockResolvedValueOnce(location)
      .mockResolvedValueOnce(updated)
      .mockResolvedValue({ ...updated, staff: [{ ...paid, settled: true }] });
    const checkout = await coverLastVisit();
    const card = button(t.visit.paymentMethods.card);
    expect(card.accessibilityRole).toBe('button');
    expect(card.accessibilityLabel).toBe(t.visit.paymentMethods.card);
    expect(card.accessibilityState).toMatchObject({ selected: true, disabled: false });
    expect(card.style).toContainEqual({ flexBasis: '100%' });
    await press(pay, true);
    expect(checkout.mock.calls).toEqual([
      ['org', 'loc', 'v', 7, { method: 'card', totalGrosze: 2501, tipGrosze: 0 }, undefined],
    ]);
    expect(request.mock.calls.filter((call) => call[3])).toEqual([['org', 'loc', date, paid]]);
    expect(button(w.finished).disabled).toBe(true);
    await press(t.visit.back);
    expect(texts()).toContain(w.allFinished);
  });

  it('does not auto-finish from a late post-payment read after leaving the screen', async () => {
    let resolve!: (day: DaySettlement) => void;
    const late = new Promise<DaySettlement>((done) => {
      resolve = done;
    });
    const request = jest
      .spyOn(api, 'settlement')
      .mockResolvedValueOnce(location)
      .mockReturnValueOnce(late)
      .mockResolvedValue(updated);
    await coverLastVisit();
    await press(pay);
    expect(request).toHaveBeenCalledTimes(2);
    const signal = request.mock.calls[1]?.[4];
    expect(signal?.aborted).toBe(false);
    await act(async () => root.render(null));
    expect(signal?.aborted).toBe(true);
    await act(async () => resolve(updated));
    expect(request).toHaveBeenCalledTimes(2);
  });
});
