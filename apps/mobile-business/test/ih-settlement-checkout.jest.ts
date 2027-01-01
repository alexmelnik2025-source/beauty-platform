import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import {
  ApiError,
  BusinessApi,
  type AppointmentDetail,
  type DaySettlement,
  type Shift,
} from '../src/api';
import { formatPrice } from '../src/day';
import { splitMoney, visitMoney, type Settlement } from '../src/checkout';
import { DICTIONARIES, fill } from '../src/i18n';
import { SettlementScreen } from '../src/screens/SettlementScreen';
import { VisitCheckout } from '../src/screens/VisitCheckout';

// Keep React state and effects real. Register only mounted native controls and text.
type Control = {
  label?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  disabled?: boolean;
  busy?: boolean;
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
function MockGroup({ children }: Control) {
  return children;
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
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
jest.mock('../src/screens/ProductSalesSection', () => ({ ProductSalesSection: () => null }));
jest.mock('../src/screens/VisitVoucherSection', () => ({ VisitVoucherSection: () => null }));
jest.mock('../src/screens/PaymentMethodPicker', () => ({
  PaymentMethodPicker: ({ onChange }: { onChange: (method: string) => void }) =>
    createElement(MockControl, { label: 'rest in cash', onPress: () => onChange('cash') }),
}));
jest.mock('../src/screens/DaySummaryScreen', () => ({}));

function button(label: string) {
  const match = [...controls].find(
    (c) =>
      c.onPress &&
      (c.label ?? c.accessibilityLabel ?? (c.children as { props?: Control })?.props?.children) ===
        label,
  );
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
async function input(label: string, text: string) {
  const field = [...controls].find((c) => c.onChangeText && c.accessibilityLabel === label);
  if (!field) throw new Error('Missing field: ' + label);
  await act(async () => field.onChangeText!(text));
}
const texts = () => [...controls].map((c) => c.children);
const t = DICTIONARIES.pl;
const date = '2026-12-25';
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

const topUp = (rest: number, way: 'cash' | 'card' | 'blik') =>
  fill(t.checkout.topUp, { amount: visitMoney(rest, 'PLN', 'pl', true) }) +
  ': ' +
  t.checkout.restBy[way];

describe('SettlementScreen', () => {
  const shift: Shift = {
    id: 's',
    name: 'Ada',
    clients: 2,
    totalGrosze: 17050,
    cashGrosze: 12050,
    cardGrosze: 5000,
    tipsOutGrosze: 725,
    missing: 0,
    settled: false,
    snapshot: 'v1',
    visits: [],
  };
  const day: DaySettlement = {
    date,
    controlled: true,
    scope: 'own',
    servicesGrosze: 17050,
    productsGrosze: 0,
    staff: [shift],
  };
  const open = () =>
    act(async () =>
      root.render(createElement(SettlementScreen, { ...common, date, onBack: jest.fn() })),
    );

  it('preserves hundredths in shift totals even when Intl defaults to whole units', async () => {
    jest.spyOn(api, 'settlement').mockResolvedValue({
      ...day,
      staff: [{ ...shift, cashGrosze: 123456789, cardGrosze: 1, tipsOutGrosze: 0 }],
    });
    await act(async () =>
      root.render(
        createElement(SettlementScreen, {
          ...common,
          salon: { ...salon, currency: 'JPY' },
          date,
          onBack: jest.fn(),
        }),
      ),
    );
    expect(texts()).toEqual(
      expect.arrayContaining([formatPrice(123456789, 'JPY', 'pl'), formatPrice(1, 'JPY', 'pl')]),
    );
  });

  it('retries a failed read and shows an empty day without a finish action', async () => {
    const read = jest
      .spyOn(api, 'settlement')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ ...day, staff: [], servicesGrosze: 0 });
    await open();
    expect(texts()).toContain(t.error.network);
    await press(t.day.refresh);
    expect(read).toHaveBeenCalledTimes(2);
    expect(texts()).toContain(t.accounting.empty);
    expect(texts()).not.toContain(t.error.network);
    expect([...controls].some((c) => c.label?.startsWith(t.accounting.finish))).toBe(false);
  });

  it('subtracts tips from cash and sends one shift snapshot on two simultaneous taps', async () => {
    const settled = { ...day, staff: [{ ...shift, settled: true }] };
    const request = jest
      .spyOn(api, 'settlement')
      .mockResolvedValueOnce(day)
      .mockResolvedValue(settled);
    await open();
    expect(texts()).toEqual(
      expect.arrayContaining([money(12050), money(5000), money(-725), money(11325)]),
    );
    await press(t.accounting.finish, true);
    expect(request).toHaveBeenCalledTimes(3);
    expect(request).toHaveBeenNthCalledWith(2, 'org', 'loc', date, shift);
    expect(request).toHaveBeenNthCalledWith(
      3,
      'org',
      'loc',
      date,
      undefined,
      expect.any(AbortSignal),
    );
    expect(button(t.accounting.finished).disabled).toBe(true);
  });

  const unpaidVisit = {
    id: 'v',
    version: 3,
    time: '12:00',
    customer: 'Jan',
    completed: true,
    paid: false,
    marked: false,
    method: null,
    amountGrosze: 5000,
    dueGrosze: 4000,
    bonusGrosze: 1000,
    voucherGrosze: 0,
    tipGrosze: 0,
    tipPaidOut: false,
  };

  it('shows a lost no-show response and waits for refresh before retrying', async () => {
    const visit = { ...unpaidVisit, completed: false, ended: true };
    jest
      .spyOn(api, 'settlement')
      .mockResolvedValue({ ...day, staff: [{ ...shift, missing: 1, visits: [visit] }] });
    const status = jest.spyOn(api, 'setStatus').mockRejectedValue(new Error('offline'));
    await open();
    await press(t.accounting.cameNot, true);
    expect(status).toHaveBeenCalledTimes(1);
    expect(texts()).toContain(t.error.network);
    expect(button(t.accounting.cameNot).disabled).toBe(true);
    await press(t.day.refresh);
    expect(texts()).not.toContain(t.error.network);
    expect(button(t.accounting.cameNot).disabled).toBe(false);
    expect(status).toHaveBeenCalledTimes(1);
  });

  it('keeps a corrected cash amount unsaved when the previous close returns late', async () => {
    const till = {
      date,
      currency: 'PLN',
      controlled: true,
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
    };
    jest.spyOn(api, 'settlement').mockResolvedValue({ ...day, scope: 'location', staff: [] });
    jest.spyOn(api, 'tillClose').mockResolvedValue(till);
    let resolveClose!: (result: typeof till) => void;
    const close = jest
      .spyOn(api, 'closeTill')
      .mockResolvedValue(till)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveClose = resolve;
          }),
      );
    await act(async () =>
      root.render(
        createElement(SettlementScreen, {
          ...common,
          salon: { ...salon, role: 'owner' },
          date,
          onBack: jest.fn(),
        }),
      ),
    );
    await input(t.accounting.counted, '10');
    await input(t.accounting.fiscal, '0');
    await press(t.day.tillClose, true);
    expect(close).toHaveBeenCalledTimes(1);
    await input(t.accounting.counted, '12');
    await act(async () => resolveClose(till));
    await press(t.day.tillClose);
    expect(close.mock.calls.map((call) => call[3])).toEqual([1000, 1200]);
    expect(button(t.day.tillClosed).disabled).toBe(true);
  });

  it('blocks another payment after an uncertain network result until a fresh read', async () => {
    const visit = unpaidVisit;
    jest
      .spyOn(api, 'settlement')
      .mockResolvedValue({ ...day, staff: [{ ...shift, missing: 1, visits: [visit] }] });
    const pay = jest.spyOn(api, 'checkout').mockRejectedValue(new Error('offline'));
    await open();
    expect([...controls].find((c) => c.label?.startsWith(t.accounting.finish))?.disabled).toBe(
      true,
    );
    await press(t.visit.paymentMethods.cash);
    await input(t.checkout.tip, '٢٫٥٠');
    expect(button(t.checkout.settle + ' · ' + money(4250)).disabled).toBeFalsy();
    await input(t.checkout.tip, '2,50');
    await input(t.checkout.note, ' Reszta jutro ');
    const label = t.checkout.settle + ' · ' + money(4250);
    await press(label, true);
    expect(pay).toHaveBeenCalledTimes(1);
    expect(pay).toHaveBeenCalledWith(
      'org',
      'loc',
      'v',
      3,
      {
        method: 'cash',
        tipGrosze: 250,
        totalGrosze: 4250,
      },
      'Reszta jutro',
    );
    expect(texts()).toContain(t.error.network);
    expect(button(label).disabled).toBe(true);
    await press(t.day.refresh);
    expect(button(label).disabled).toBe(false);
    expect(pay).toHaveBeenCalledTimes(1);
  });

  it('ignores a late answer about another code and reads the balance again after a refusal', async () => {
    const visit = {
      id: 'v',
      version: 3,
      time: '12:00',
      customer: 'Ola',
      completed: true,
      paid: false,
      marked: false,
      method: null,
      amountGrosze: 12000,
      dueGrosze: 12000,
      bonusGrosze: 0,
      voucherGrosze: 0,
      tipGrosze: 0,
      tipPaidOut: false,
    };
    jest
      .spyOn(api, 'settlement')
      .mockResolvedValue({ ...day, staff: [{ ...shift, missing: 1, visits: [visit] }] });
    const answers: ((balanceGrosze: number) => Promise<void>)[] = [];
    const look = jest.spyOn(api, 'visitVoucherBalance').mockImplementation(
      () =>
        new Promise((resolve) => {
          answers.push((balanceGrosze) =>
            act(async () => resolve({ balanceGrosze, validUntil: null, status: 'active' })),
          );
        }),
    );
    const pay = jest
      .spyOn(api, 'checkout')
      .mockRejectedValue(new ApiError(409, '', 'VOUCHER_BALANCE_CHANGED'));
    await open();
    await press(t.checkout.voucher);
    const whole = t.checkout.settle + ' · ' + money(12000);
    const split = (a: number, b: number) =>
      t.checkout.settle + ' · ' + splitMoney(a, b, 'PLN', 'pl');
    await input(t.checkout.code, 'AAAA222');
    expect(look).not.toHaveBeenCalled();
    await input(t.checkout.code, 'AAAA2222');
    await input(t.checkout.code, 'BBBB2222');
    expect(texts()).toContain(t.loading);
    await answers[0]!(30000);
    expect(button(whole).disabled).toBe(true);
    await answers[1]!(8000);
    expect(button(split(8000, 4000)).disabled).toBe(true);
    await press(topUp(4000, 'blik'));
    await press(split(8000, 4000), true);
    expect(pay.mock.calls).toEqual([
      [
        'org',
        'loc',
        'v',
        3,
        {
          method: 'voucher',
          tipGrosze: 0,
          totalGrosze: 12000,
          voucherCode: 'BBBB2222',
          voucherGrosze: 8000,
          restMethod: 'blik',
        },
        undefined,
      ],
    ]);
    // The old balance is gone at once; the new one comes with its own difference.
    expect(texts().flat()).toContain(t.checkout.voucherChanged);
    expect(button(whole).disabled).toBe(true);
    await answers[2]!(5000);
    expect(button(split(5000, 7000)).disabled).toBe(false);
    expect(look).toHaveBeenCalledTimes(3);
  });
});

describe('VisitCheckout', () => {
  const w = t.checkout;
  const visit = {
    id: 'v',
    service: { id: 's', name: 'Cut' },
    staff: { id: 'a', displayName: 'Ada' },
    time: '12:00',
    tipGrosze: 0,
    priceGrosze: null,
    discountGrosze: null,
  } as AppointmentDetail;
  const onPay = jest.fn<(settlement: Settlement) => void>();
  const onCame = jest.fn(async () => true);
  const mixedLabel = `${w.mixed} (${w.mixedHint})`;
  beforeEach(() => {
    onPay.mockClear();
    onCame.mockClear();
  });
  function render(data: AppointmentDetail, busy = false, error?: string, mayTip = true) {
    return act(async () =>
      root.render(
        createElement(VisitCheckout, {
          ...common,
          visit: data,
          onPay,
          onCame,
          busy,
          error,
          mayTip,
          onClose: jest.fn(),
        }),
      ),
    );
  }
  const payLabel = (grosze: number) => money(grosze) + ' · ' + w.settle;

  it('defaults missing prices and extras to zero and requires a payment method', async () => {
    await render(visit);
    const action = button(payLabel(0));
    expect(action.disabled).toBe(true);
    await act(async () => action.onPress!());
    expect(onPay).not.toHaveBeenCalled();
  });

  it('takes a visit without a tip in two taps on one screen', async () => {
    await render({ ...visit, priceGrosze: 20000, discountGrosze: 4000 });
    await press(w.terminal);
    await press(payLabel(16000));
    expect(onPay.mock.calls).toEqual([
      [
        {
          dueGrosze: 16000,
          checkout: {
            method: 'card',
            serviceIds: [],
            discountGrosze: 0,
            tipGrosze: 0,
            totalGrosze: 16000,
          },
        },
      ],
    ]);
  });

  it('tips only the discounted services and splits the remaining balance including products', async () => {
    await render({
      ...visit,
      priceGrosze: 10000,
      discountGrosze: 500,
      productsGrosze: 1200,
      paidBonusGrosze: 1000,
      voucherGrosze: 500,
      serviceOptions: [{ id: 'extra', name: 'Extra', priceGrosze: 1500 }],
    });
    await press(w.add);
    await press('Extra · ' + money(1500));
    await press(w.discount);
    await input(w.discount + ' (zł)', '10,00');
    await press('10%');
    await press(mixedLabel);
    const label = payLabel(10700);
    await input(t.visit.paymentMethods.cash, '97');
    await press(w.now);
    expect(button(label).disabled).toBe(true);
    await input(t.visit.paymentMethods.cash, '30,50');
    expect(texts()).toContain(money(7650));
    await press(label);
    expect(onPay).toHaveBeenCalledWith({
      dueGrosze: 9200,
      checkout: {
        method: 'mixed',
        serviceIds: ['extra'],
        discountGrosze: 1000,
        tipGrosze: 1000,
        totalGrosze: 10700,
        cashGrosze: 3050,
        payTipNow: true,
      },
    });
  });

  it('ignores a second tap while busy and preserves the voucher for a manual retry', async () => {
    const data = { ...visit, priceGrosze: 4321 };
    const look = jest
      .spyOn(api, 'visitVoucherBalance')
      .mockResolvedValue({ balanceGrosze: 5000, validUntil: null, status: 'active' });
    await render(data);
    await press(w.voucher);
    const label = payLabel(4321);
    await input(w.code, '   ');
    expect(button(label).disabled).toBe(true);
    expect(look).not.toHaveBeenCalled();
    await input(w.code, ' ABCD1234 ');
    await press(label);
    await render(data, true);
    expect(button(label).busy).toBe(true);
    await act(async () => button(label).onPress!());
    expect(onPay).toHaveBeenCalledTimes(1);
    await render(data, false, t.error.network);
    expect(texts()).toContain(t.error.network);
    expect(onPay).toHaveBeenCalledTimes(1);
    await press(label);
    expect(onPay).toHaveBeenCalledTimes(2);
    expect(onPay).toHaveBeenLastCalledWith({
      dueGrosze: 4321,
      checkout: {
        method: 'voucher',
        serviceIds: [],
        discountGrosze: 0,
        tipGrosze: 0,
        totalGrosze: 4321,
        voucherCode: 'ABCD1234',
        voucherGrosze: 4321,
      },
    });
  });

  it('takes the difference in the chosen way and asks about a card tip', async () => {
    jest
      .spyOn(api, 'visitVoucherBalance')
      .mockResolvedValue({ balanceGrosze: 8000, validUntil: null, status: 'active' });
    await render({ ...visit, priceGrosze: 12000 });
    await press('5%');
    await press(w.voucher);
    await input(w.code, 'abcd-1234');
    const label = splitMoney(8000, 4600, 'PLN', 'pl') + ' · ' + w.settle;
    expect(button(label).disabled).toBe(true);
    await press(topUp(4600, 'cash'));
    expect(button(label).disabled).toBe(false);
    await press(topUp(4600, 'card'));
    expect(button(label).disabled).toBe(true);
    await press(w.later);
    await press(label);
    expect(onPay).toHaveBeenCalledWith({
      dueGrosze: 12000,
      checkout: {
        method: 'voucher',
        serviceIds: [],
        discountGrosze: 0,
        tipGrosze: 600,
        totalGrosze: 12600,
        payTipNow: false,
        voucherCode: 'ABCD1234',
        voucherGrosze: 8000,
        restMethod: 'card',
      },
    });
  });

  it('pays a part with bonuses and asks how the rest was paid', async () => {
    await render({ ...visit, priceGrosze: 10000, availableBonusGrosze: 3001 });
    await press('5%');
    await press(t.visit.paymentMethods.bonusy);
    const label = payLabel(7499);
    expect(button(label).disabled).toBe(true);
    await press('rest in cash');
    await press(label);
    expect(onPay).toHaveBeenCalledWith({
      dueGrosze: 10000,
      method: 'cash',
      tipGrosze: 500,
      bonusGrosze: 3001,
    });
  });

  it('refuses additions that a transfer cannot carry instead of losing them', async () => {
    await render({
      ...visit,
      priceGrosze: 10000,
      serviceOptions: [{ id: 'extra', name: 'Extra', priceGrosze: 1500 }],
    });
    await press(w.add);
    await press('Extra · ' + money(1500));
    await press(t.visit.paymentMethods.transfer);
    expect(button(payLabel(11500)).disabled).toBe(true);
    await press('Extra · ' + money(1500));
    await press(payLabel(10000));
    expect(onPay).toHaveBeenCalledWith({ dueGrosze: 10000, method: 'transfer', tipGrosze: 0 });
  });

  it('refuses a separate tip where the server would', async () => {
    await render({ ...visit, priceGrosze: 10000 }, false, undefined, false);
    await press(t.visit.paymentMethods.other);
    await press('10%');
    expect(button(payLabel(11000)).disabled).toBe(true);
    await press(w.terminal);
    await press(w.later);
    await press(payLabel(11000));
    expect(onPay).toHaveBeenCalledTimes(1);
  });

  it('needs an explicit "came" for products and bonuses of a visit in progress', async () => {
    await render({
      ...visit,
      status: 'confirmed',
      priceGrosze: 10000,
      customer: { id: 'c', name: 'Ewa' } as AppointmentDetail['customer'],
    });
    await press(t.visit.paymentMethods.bonusy);
    expect(button(payLabel(10000)).disabled).toBe(true);
    await press(t.visit.markCame);
    expect(onCame).toHaveBeenCalledTimes(1);
    expect(onPay).not.toHaveBeenCalled();
  });
});
