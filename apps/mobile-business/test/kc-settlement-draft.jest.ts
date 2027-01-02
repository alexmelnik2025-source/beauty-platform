import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import {
  ApiError,
  BusinessApi,
  type AppointmentDetail,
  type DaySettlement,
  type TillClose,
} from '../src/api';
import { formatPrice } from '../src/day';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { DICTIONARIES, fill } from '../src/i18n';
import { SettlementScreen } from '../src/screens/SettlementScreen';

// Keep React state and effects real. Register only mounted native controls and text.
type Control = {
  label?: string;
  accessibilityLabel?: string;
  accessibilityState?: { selected: boolean };
  children?: ReactNode;
  disabled?: boolean;
  value?: string;
  onPress?: () => void;
  onChangeText?: (value: string) => void;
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
  VisitActionLayout: (p: { children: ReactNode; error: ReactNode; action: ReactNode }) =>
    createElement(Fragment, null, p.children, p.error, p.action),
}));
jest.mock('../src/screens/DaySummaryScreen', () => ({}));

const t = DICTIONARIES.pl;
const w = t.accounting;
const date = '2026-12-31';
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
const money = (grosze: number) => formatPrice(grosze, 'PLN', 'pl');
let root: { render(node: ReactNode): void; unmount(): void };
let store: ReturnType<typeof createDraftStore>;

const visit = {
  id: 'v',
  version: 7,
  time: '15:00',
  customer: 'Jan',
  completed: true,
  paid: false,
  marked: false,
  method: null,
  amountGrosze: 2500,
  dueGrosze: 2500,
  bonusGrosze: 0,
  voucherGrosze: 0,
  tipGrosze: 0,
  tipPaidOut: false,
};
const shift = {
  id: 's',
  name: 'Ada',
  clients: 1,
  totalGrosze: 2500,
  cashGrosze: 0,
  cardGrosze: 0,
  tipsOutGrosze: 0,
  missing: 1,
  settled: false,
  snapshot: 'v1',
  visits: [visit],
};
const day: DaySettlement = {
  date,
  controlled: true,
  scope: 'location',
  servicesGrosze: 2500,
  productsGrosze: 0,
  staff: [shift],
};
const till: TillClose = {
  date,
  currency: 'PLN',
  controlled: true,
  expectedCashGrosze: 2500,
  visitsCashGrosze: 2500,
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
const closed: TillClose = {
  ...till,
  close: {
    fiscal: { totalGrosze: 9900 },
    countedCashGrosze: 9900,
    expectedCashGrosze: 2500,
    differenceGrosze: 7400,
    note: null,
    nonCashChecked: false,
    closedByName: 'Ola',
    closedAt: '2026-12-31T20:00:00.000Z',
  },
};
const paidDay: DaySettlement = {
  ...day,
  staff: [
    {
      ...shift,
      missing: 0,
      settled: true,
      cardGrosze: 2500,
      visits: [{ ...visit, version: 8, paid: true, marked: true, method: 'card' }],
    },
  ],
};

function create() {
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  return createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
}
const open = (on = date) =>
  act(async () =>
    root.render(
      createElement(FormDrafts, {
        store,
        children: createElement(SettlementScreen, {
          api,
          t,
          locale: 'pl',
          timeZone: 'Europe/Warsaw',
          salon: {
            orgId: 'org',
            orgName: 'Org',
            locationId: 'loc',
            locationName: 'Salon',
            city: '',
            role: 'manager',
            currency: 'PLN',
          },
          date: on,
          onBack: jest.fn(),
        }),
      }),
    ),
  );
/** The app was closed: the screen is gone, the saved fields stay. */
async function reopen(on = date) {
  await act(async () => root.unmount());
  root = create();
  await open(on);
}
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  store = createDraftStore();
  root = create();
  jest.spyOn(api, 'shopOrders').mockResolvedValue({ currency: 'PLN', openCount: 0, orders: [] });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});

const named = (label: string) =>
  [...controls].find((c) => (c.label ?? c.accessibilityLabel) === label);
async function press(label: string) {
  const target = named(label);
  if (!target?.onPress || target.disabled) throw new Error('Cannot press: ' + label);
  await act(async () => target.onPress!());
}
async function type(label: string, value: string) {
  const input = named(label);
  if (!input?.onChangeText) throw new Error('Missing field: ' + label);
  await act(async () => input.onChangeText!(value));
}
const cover = fill(w.cover, { name: shift.name });
const card = t.visit.paymentMethods.card;

it('restores an unfinished payment after the app was closed', async () => {
  jest.spyOn(api, 'settlement').mockResolvedValue(day);
  jest.spyOn(api, 'tillClose').mockResolvedValue(till);
  await open();
  await press(cover);
  await press(card);
  await type(t.checkout.tip, '12,50');
  await type(t.checkout.note, 'dopłata jutro');
  await press(t.checkout.later);

  await reopen();
  await press(cover);
  expect(named(card)?.accessibilityState?.selected).toBe(true);
  expect(named(t.checkout.tip)?.value).toBe('12,50');
  expect(named(t.checkout.note)?.value).toBe('dopłata jutro');
  expect(named(t.checkout.settle + ' · ' + money(3750))?.disabled).toBe(false);
});

it('keeps the typed tip and note when "came" was saved but the payment got no answer', async () => {
  const waiting = { ...visit, completed: false, ended: true };
  jest
    .spyOn(api, 'settlement')
    .mockResolvedValueOnce({ ...day, staff: [{ ...shift, visits: [waiting] }] })
    .mockResolvedValue({ ...day, staff: [{ ...shift, visits: [{ ...visit, version: 8 }] }] });
  jest.spyOn(api, 'tillClose').mockResolvedValue(till);
  jest.spyOn(api, 'setStatus').mockResolvedValue({ version: 8 } as AppointmentDetail);
  const checkout = jest.spyOn(api, 'checkout').mockRejectedValue(new ApiError(503, ''));
  await open();
  await press(cover);
  await press(t.visit.paymentMethods.cash);
  await type(t.checkout.tip, '5');
  await type(t.checkout.note, 'stały klient');
  await press(t.checkout.settle + ' · ' + money(3000));
  expect(checkout).toHaveBeenCalledTimes(1);
  await press(t.day.refresh);
  await press(t.visit.paymentMethods.cash);
  expect(named(t.checkout.tip)?.value).toBe('5');
  expect(named(t.checkout.note)?.value).toBe('stały klient');
});

it('forgets the form of a settled visit and of another day', async () => {
  const settlement = jest.spyOn(api, 'settlement').mockResolvedValue(day);
  jest.spyOn(api, 'tillClose').mockResolvedValue(till);
  jest.spyOn(api, 'checkout').mockResolvedValue({} as AppointmentDetail);
  await open();
  await press(cover);
  await press(card);
  await type(t.checkout.note, 'dopłata jutro');
  settlement.mockResolvedValue(paidDay);
  await press(t.checkout.settle + ' · ' + money(2500));
  // The payment was taken back later: the form starts empty again.
  settlement.mockResolvedValue(day);
  await reopen();
  await press(cover);
  await press(card);
  expect(named(t.checkout.note)?.value).toBe('');
  await type(t.checkout.note, 'z wczoraj');

  settlement.mockResolvedValue({ ...day, date: '2027-01-01' });
  jest.spyOn(api, 'tillClose').mockResolvedValue({ ...till, date: '2027-01-01' });
  await reopen('2027-01-01');
  await press(cover);
  await press(card);
  expect(named(t.checkout.note)?.value).toBe('');
});

it('restores the counted till and drops it once the till is closed', async () => {
  jest.spyOn(api, 'settlement').mockResolvedValue(paidDay);
  const read = jest.spyOn(api, 'tillClose').mockResolvedValue(till);
  await open();
  await type(w.counted, '25');
  await type(w.fiscal, '25,00');
  await press(w.split);
  await type(w.services, '20');

  await reopen();
  expect(named(w.counted)?.value).toBe('25');
  expect(named(w.fiscal)?.value).toBe('25,00');
  expect(named(w.services)?.value).toBe('20');

  // Somebody else closed the till meanwhile: their numbers win over the old draft.
  read.mockResolvedValue(closed);
  await reopen();
  expect(named(w.counted)?.value).toBe('99');

  // An edit of the closed till survives, a saved one is not a draft any more.
  await type(w.counted, '98');
  await reopen();
  expect(named(w.counted)?.value).toBe('98');
  const again = {
    ...closed,
    close: { ...closed.close!, countedCashGrosze: 9800, closedAt: '2026-12-31T21:00:00.000Z' },
  };
  jest.spyOn(api, 'closeTill').mockResolvedValue(again);
  await press(t.day.tillClose);
  expect(named(t.day.tillClosed)?.disabled).toBe(true);
  expect(named(w.counted)?.value).toBe('98');
  read.mockResolvedValue({ ...again, close: { ...again.close, countedCashGrosze: 9700 } });
  await reopen();
  expect(named(w.counted)?.value).toBe('97');
});
