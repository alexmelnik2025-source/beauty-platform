import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  act,
  createContext,
  createElement,
  useContext,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import type { TextProps } from 'react-native';
import { BusinessApi, type DayNet } from '../src/api';
import { olderReport } from '../src/dayReport';
import { DICTIONARIES } from '../src/i18n';
import { DayReport } from '../src/screens/DayReport';
import { dayReportWords } from '../src/screens/dayReportWords';
import { dayNetWords } from '../src/screens/dayNetWords';

// Keep the real report loader, category buttons and sale navigation mounted together.
type Children = { children: ReactNode };
type Press = () => void;
const action = createContext<Press | null>(null);
const modal = createContext(false);
const texts = new Set<TextProps & { details: boolean; press: Press | null }>();
function MockText(props: TextProps) {
  const details = useContext(modal);
  const press = useContext(action);
  useLayoutEffect(() => {
    const text = { ...props, details, press };
    texts.add(text);
    return () => {
      texts.delete(text);
    };
  }, [props, details, press]);
  return null;
}
function MockView({ children }: Children) {
  return children;
}
function MockButton({ children, onPress }: Children & { onPress: Press }) {
  return createElement(action.Provider, { value: onPress }, children);
}
function MockModal({ children }: Children) {
  return createElement(modal.Provider, { value: true }, children);
}
jest.mock('react-native', () => ({
  StyleSheet: { create: (styles: object) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  Text: MockText,
  View: MockView,
  ScrollView: MockView,
  Modal: MockModal,
}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: MockView }));
jest.mock('../src/screens/DaySummaryScreen', () => ({ DaySummaryScreen: MockView }));
jest.mock('../src/screens/PaymentNote', () => ({ DayNotes: MockView }));
jest.mock('../src/ui', () => ({
  colors: {},
  BusinessNetworkContext: jest.requireActual<typeof import('react')>('react').createContext(null),
  Card: MockView,
  Pressable: MockButton,
  ErrorText: MockText,
  Button: ({ label, onPress }: { label: string; onPress: Press }) =>
    createElement(MockButton, { onPress, children: createElement(MockText, {}, label) }),
}));

const empty: DayNet['products'] = {
  grossGrosze: 0,
  vatGrosze: null,
  withoutVatGrosze: null,
  commissionPercent: null,
  commissionGrosze: 0,
  netGrosze: 0,
  vatPercent: null,
  commissionBase: 'gross',
  monthTopUpGrosze: 0,
  purchaseCostGrosze: 0,
  lines: [],
};
const day: DayNet = {
  date: '2027-01-01',
  currency: 'PLN',
  vatConfigured: true,
  vatPayer: false,
  netGrosze: 0,
  revenueGrosze: 0,
  payments: [],
  vatGrosze: null,
  commissionGrosze: 0,
  monthTopUpGrosze: 0,
  purchaseCostGrosze: 0,
  productsWithoutCost: 0,
  services: empty,
  products: empty,
  tipsGrosze: 0,
  vouchersSoldGrosze: 0,
  deliveryFeesGrosze: 0,
};
function productDay(grossGrosze: number, purchaseCostGrosze: number): DayNet {
  const netGrosze = grossGrosze - purchaseCostGrosze;
  const amounts = { grossGrosze, purchaseCostGrosze, netGrosze };
  return {
    ...day,
    revenueGrosze: grossGrosze,
    netGrosze,
    purchaseCostGrosze,
    payments: [{ method: 'blik', amountGrosze: grossGrosze }],
    products: {
      ...empty,
      ...amounts,
      lines: [
        {
          ...amounts,
          id: 'oil',
          name: 'Oil',
          quantity: 2,
          time: '09:45',
          staffName: null,
          methods: ['blik'],
          vatGrosze: null,
          withoutVatGrosze: null,
          commissionPercent: null,
          commissionGrosze: 0,
        },
      ],
    },
  };
}
const report = (net: DayNet) =>
  olderReport(
    {
      date: net.date,
      scope: 'location',
      staff: [],
      payments: net.payments,
      totalGrosze: net.revenueGrosze,
      ownerShareGrosze: net.netGrosze,
      unassignedProductsGrosze: net.revenueGrosze,
    },
    net,
    'PLN',
  );
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'owner',
  currency: 'PLN',
} as const;
const t = DICTIONARIES.pl;
const products = dayReportWords.pl.products;
let root: { render(node: ReactNode): void; unmount(): void };
const request = jest.fn<() => Promise<unknown>>();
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
  jest
    .spyOn(api as unknown as { authed: typeof request }, 'authed')
    .mockImplementation(request.mockReset());
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const show = (date = day.date, refresh = 1) =>
  act(async () =>
    root.render(
      createElement(DayReport, {
        api,
        salon,
        date,
        locale: 'pl',
        t,
        refresh,
        enabled: true,
        hidden: false,
        refreshProps: {},
        onBack: () => {},
        onVisit: () => {},
      }),
    ),
  );
const details = () => [...texts].filter((text) => text.details);
const labels = () =>
  details()
    .map((text) => text.accessibilityLabel)
    .filter(Boolean);
async function press(label: string, inModal = false, twice = false) {
  const button = [...texts].find(
    (text) => text.details === inModal && text.children === label && text.press,
  );
  expect(button).toBeDefined();
  await act(async () => {
    button!.press!();
    if (twice) button!.press!();
  });
}
async function openSale(net: DayNet) {
  request.mockResolvedValueOnce(report(net));
  await show();
  await press(products);
  await press(products, true);
}

it('shows a refund only once after a double tap and credits the returned stock on the sale', async () => {
  request.mockResolvedValueOnce(report(productDay(-8500, -2400)));
  await show();
  await press(products, false, true);
  await press(products, true, true);
  expect(
    details()
      .filter((text) => text.accessibilityRole === 'header')
      .map((text) => text.children),
  ).toEqual([['Oil', ' × 2']]);
  expect(details().map((text) => text.children)).toContain('09:45 · BLIK');
  expect(labels()).toEqual(['-85\u00a0zł', '+\u00a024\u00a0zł', '−\u00a061\u00a0zł']);
});

it('keeps the large sale balance readable and spoken whole at 320px and 200% font scale', async () => {
  await openSale(productDay(123_456_789_099, 101));
  const balance = details().find(
    (text) => text.accessibilityLabel === '1\u00a0234\u00a0567\u00a0889,98\u00a0zł',
  );
  expect(balance?.children).toBe('1\u00a0\u200b234\u00a0\u200b567\u00a0\u200b889,98 zł');
  expect(balance?.allowFontScaling).not.toBe(false);
  expect(balance?.numberOfLines ?? 0).toBe(0);
  expect(balance?.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
});

it('distinguishes an unknown purchase cost from a zero cost in a partial sale', async () => {
  const net = productDay(750, 0);
  net.productsWithoutCost = 2;
  net.products.lines = [
    null,
    { ...net.products.lines[0], methods: null, purchaseCostGrosze: null, netGrosze: undefined },
  ] as unknown as DayNet['products']['lines'];
  await openSale(net);
  expect(details().map((text) => text.children)).toEqual(
    expect.arrayContaining(['09:45', dayNetWords.pl.noCost]),
  );
  expect(labels()).toEqual(['7,50\u00a0zł', dayNetWords.pl.noCost, '—']);
});

it('retries an incomplete net response and opens the recovered sale', async () => {
  const net = productDay(3700, 1200);
  request
    .mockResolvedValueOnce({ ...report(net), net: { ...net, netGrosze: null } })
    .mockResolvedValueOnce(report(net));
  await show();
  expect([...texts].map((text) => text.children)).not.toContain(products);
  await press(t.retry);
  await press(products);
  await press(products, true);
  expect(labels()).toContain('25\u00a0zł');
  expect(request).toHaveBeenCalledTimes(2);
});

it('drops open sales on switching to an empty day and ignores a late refresh of the previous day', async () => {
  await openSale(productDay(5500, 1000));
  expect(labels()).toContain('45\u00a0zł');
  let finish!: (value: ReturnType<typeof report>) => void;
  request.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await show(day.date, 2);
  const tomorrow = { ...day, date: '2027-01-02' };
  request.mockResolvedValueOnce(report(tomorrow));
  await show(tomorrow.date, 2);
  expect(details()).toHaveLength(0);
  await press(products);
  const checkEmpty = () => {
    expect(details().find((text) => text.children === products)?.accessibilityRole).toBe('header');
    expect(labels()).toEqual(Array(7).fill('0\u00a0zł'));
    expect(
      [...texts].filter((text) => text.accessibilityLabel === '0\u00a0zł\u00a0›'),
    ).toHaveLength(2);
  };
  checkEmpty();
  await act(async () => finish(report(productDay(9900, 1000))));
  checkEmpty();
});
