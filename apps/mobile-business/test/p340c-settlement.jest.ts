import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import { BusinessApi, type Calendar, type DaySettlement, type Shift } from '../src/api';
import { formatPrice } from '../src/day';
import { DICTIONARIES } from '../src/i18n';
import { SettlementScreen } from '../src/screens/SettlementScreen';

import { SettleGate, useSettleDay } from '../src/screens/SettleGate';
import { useSettleHold } from '../src/settleHold';
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
// Keep React state and effects real. Register only mounted native controls and text.
type Control = {
  label?: string;
  style?: { flexBasis?: string }[];
  accessibilityLabel?: string;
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
  Platform: { OS: 'android', select: () => undefined },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Keyboard: { dismiss: () => {} },
  ScrollView: MockGroup,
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
  const match = [...controls].find((c) => c.onPress && c.label === label);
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
  const onBack = jest.fn();
  const open = () =>
    act(async () => root.render(createElement(SettlementScreen, { ...common, date, onBack })));

  const visit: Shift['visits'][number] = {
    id: 'v',
    version: 1,
    time: '10:00',
    customer: 'Ada',
    completed: true,
    paid: false,
    marked: false,
    method: null,
    amountGrosze: 101,
    dueGrosze: 101,
    bonusGrosze: 0,
    voucherGrosze: 0,
    tipGrosze: 0,
    tipPaidOut: false,
  };
  it.each([
    { visits: [visit] },
    { cashGrosze: -1 },
    { missing: 1, visits: [{ ...visit, dueGrosze: -1 }] },
    { cashGrosze: Number.MAX_SAFE_INTEGER, cardGrosze: 1 },
    { missing: 1, visits: [{ ...visit, ended: 'false' }] },
  ])('blocks inconsistent shift data %#', async (patch) => {
    jest
      .spyOn(api, 'settlement')
      .mockResolvedValue({ ...day, staff: [{ ...shift, ...patch } as Shift] });
    await open();
    expect(texts()).toContain(t.error.network);
    expect([...controls].some((c) => c.label?.startsWith(t.accounting.finish))).toBe(false);
  });
  it('keeps labelled methods at double text size when the optional order list is absent', async () => {
    jest
      .mocked(api.shopOrders)
      .mockResolvedValueOnce({} as Awaited<ReturnType<typeof api.shopOrders>>);
    jest
      .spyOn(api, 'settlement')
      .mockResolvedValue({ ...day, staff: [{ ...shift, missing: 1, visits: [visit] }] });
    await open();
    expect(texts()).not.toContain(t.error.network);
    for (const label of [
      t.visit.paymentMethods.cash,
      t.visit.paymentMethods.card,
      t.visit.paymentMethods.blik,
      t.checkout.voucher,
    ]) {
      const method = [...controls].find((c) => c.accessibilityLabel === label);
      expect(method?.style).toContainEqual({ flexBasis: '100%' });
    }
  });
  it('loads a new date while the old read is pending', async () => {
    let resolve!: (value: DaySettlement) => void;
    const next = '2027-01-01';
    jest
      .spyOn(api, 'settlement')
      .mockReturnValueOnce(
        new Promise((done) => {
          resolve = done;
        }),
      )
      .mockResolvedValue({ ...day, date: next, staff: [] });
    await open();
    await act(async () =>
      root.render(createElement(SettlementScreen, { ...common, date: next, onBack })),
    );
    await act(async () => resolve(day));
    expect(texts()).toContain(t.accounting.empty);
  });
  it('keeps signed tip reversals and never reloads a departed screen after double confirmation', async () => {
    let resolve!: (value: DaySettlement) => void;
    const request = jest
      .spyOn(api, 'settlement')
      .mockResolvedValueOnce({
        ...day,
        staff: [{ ...shift, cashGrosze: 101, cardGrosze: 202, tipsOutGrosze: -1 }],
      })
      .mockReturnValueOnce(
        new Promise((done) => {
          resolve = done;
        }),
      )
      .mockResolvedValue(day);
    await open();
    expect(texts()).toEqual(expect.arrayContaining([money(303), money(102)]));
    await press(t.accounting.finish, true);
    await act(async () => root.render(null));
    await act(async () => resolve(day));
    expect(request).toHaveBeenCalledTimes(2);
  });
});
function Hold() {
  useSettleHold();
  return null;
}
function Day({ calendar }: { calendar: Calendar }) {
  useSettleDay(calendar, { settling: undefined, open: jest.fn() });
  return null;
}
it('keeps the required reminder across a hold and a partial optional update', async () => {
  const show = async (required: boolean, held: boolean) => {
    const calendar = {
      settle: {
        date,
        staffId: 's',
        required,
        missing: 1,
        missingGrosze: required ? -1 : undefined,
      },
    } as Calendar;
    await act(async () =>
      root.render(
        createElement(SettleGate, {
          salon,
          t,
          locale: 'pl',
          timeZone: 'Europe/Warsaw',
          onSignOut: jest.fn(),
          children: createElement(
            Fragment,
            null,
            createElement(Day, { calendar }),
            held && createElement(Hold),
          ),
        }),
      ),
    );
  };
  await show(true, true);
  expect([...controls].some((c) => c.label === t.reminder.open)).toBe(false);
  await show(true, false);
  expect(button(t.reminder.open)).toBeDefined();
  expect(texts()).not.toContain(t.reminder.sum);
  await show(false, false);
  expect(button(t.reminder.open)).toBeDefined();
});
