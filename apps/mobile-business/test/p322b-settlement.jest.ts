import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import { BusinessApi, type DaySettlement, type Shift } from '../src/api';
import { formatPrice } from '../src/day';
import { DICTIONARIES } from '../src/i18n';
import { SettlementEntry, SettlementScreen } from '../src/screens/SettlementScreen';

// Keep React state and effects real. Register only mounted native controls and text.
type Control = {
  label?: string;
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

  it('keeps tips visible without shift snapshots in simple mode', async () => {
    jest.spyOn(api, 'settlement').mockResolvedValue({
      ...day,
      controlled: false,
      staff: [{ ...shift, snapshot: '' }],
      tipsGrosze: 123,
    });
    await act(async () =>
      root.render(
        createElement(SettlementEntry, {
          ...common,
          date,
          reload: 0,
          canReport: true,
          closed: false,
          open: jest.fn(),
        }),
      ),
    );
    expect(texts()).toContain(money(123));
  });

  it('does not confirm a shift when leaving an empty day', async () => {
    jest.spyOn(api, 'settlement').mockResolvedValue({ ...day, staff: [] });
    await open();
    await press(t.visit.back);
    expect(onBack).toHaveBeenCalledWith(false);
  });
  it.each([
    { staff: undefined },
    { staff: [null] },
    { staff: [{ ...shift, missing: undefined }] },
    { staff: [{ ...shift, snapshot: '' }] },
    { staff: [{ ...shift, cashGrosze: null }] },
    { staff: [{ ...shift, visits: [{}] }] },
    { notes: [null] },
    { date: '2027-01-01' },
  ])('rejects incomplete or wrong-day data and retries into an empty day %#', async (patch) => {
    const read = jest
      .spyOn(api, 'settlement')
      .mockResolvedValueOnce({ ...day, ...patch } as DaySettlement)
      .mockResolvedValue({ ...day, staff: [] });
    await open();
    expect(texts()).toContain(t.error.network);
    expect([...controls].some((c) => c.label === t.accounting.finish)).toBe(false);
    await press(t.day.refresh);
    expect(texts()).toContain(t.accounting.empty);
    expect(texts()).not.toContain(t.error.network);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('keeps zeroes and large sums, then requires a read after losing the finish response', async () => {
    const row = { ...shift, cashGrosze: 4_000_000_001, totalGrosze: 4_000_000_001 };
    const request = jest
      .spyOn(api, 'settlement')
      .mockResolvedValueOnce({ ...day, staff: [row] })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ ...day, staff: [{ ...row, settled: true }] });
    await open();
    expect(texts()).toContain(money(0));
    expect(texts()).toContain(money(4_000_000_001));
    await press(t.accounting.finish, true);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenNthCalledWith(2, 'org', 'loc', date, row);
    expect(button(t.accounting.finish).disabled).toBe(true);
    await press(t.day.refresh, true);
    expect(request).toHaveBeenCalledTimes(3);
    expect(button(t.accounting.finished).disabled).toBe(true);
  });
});
