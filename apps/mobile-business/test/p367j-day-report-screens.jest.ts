import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  act,
  Children,
  createElement,
  isValidElement,
  type ReactNode,
  useLayoutEffect,
} from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { BusinessApi } from '../src/api';
import { olderReport, type DayReport as Report } from '../src/dayReport';
import { DICTIONARIES } from '../src/i18n';
import { DayReport } from '../src/screens/DayReport';
import { dayReportWords } from '../src/screens/dayReportWords';

type NodeProps = {
  children?: ReactNode;
  testID?: string;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  a11yLabel?: string;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
};
const mockMounted = new Set<NodeProps>();
function mockNode(props: NodeProps) {
  useLayoutEffect(() => {
    mockMounted.add(props);
    return () => {
      mockMounted.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' || typeof props.children === 'number'
    ? null
    : props.children;
}
let mockFontScale = 1;
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Text: mockNode,
  View: mockNode,
  useWindowDimensions: () => ({ width: 320, fontScale: mockFontScale }),
}));
jest.mock('../src/ui', () => ({
  BusinessNetworkContext: jest.requireActual<typeof import('react')>('react').createContext(null),
  colors: {},
  Card: mockNode,
  Pressable: mockNode,
  Button: mockNode,
  ErrorText: mockNode,
}));
jest.mock('../src/screens/DaySummaryScreen', () => ({
  DaySummaryScreen: ({ hidden, children }: { hidden: boolean; children: ReactNode }) =>
    hidden ? null : children,
}));
jest.mock('react-native-safe-area-context', () => ({}));

const t = DICTIONARIES.ru;
const words = dayReportWords.ru;
const date = '2026-12-30';
const empty = olderReport(
  {
    date,
    scope: 'location',
    staff: [],
    payments: [],
    totalGrosze: 0,
    ownerShareGrosze: 0,
  },
  null,
  'PLN',
);
const read = jest.fn<(method: string, path: string) => Promise<Report>>();
const props: Parameters<typeof DayReport>[0] = {
  api: new BusinessApi('', { get: async () => null, set: async () => {} }),
  salon: {
    orgId: 'o',
    orgName: 'Org',
    locationId: 'l',
    locationName: 'Salon',
    city: '',
    currency: 'PLN',
    role: 'owner',
  },
  date,
  t,
  locale: 'ru',
  refresh: 1,
  enabled: true,
  hidden: false,
  refreshProps: {},
  onBack: () => {},
  onVisit: jest.fn<(id: string) => void>(),
};
let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = jest
    .requireActual<{ createRoot(container: object): typeof root }>('react-dom/client')
    .createRoot({
      nodeType: 11,
      addEventListener: () => {},
      ownerDocument: { addEventListener: () => {} },
    });
  mockFontScale = 1;
  read.mockReset();
  Object.assign(props.api, { authed: read });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.clearAllMocks();
});
const render = (change: Partial<typeof props> = {}) =>
  act(async () => root.render(createElement(DayReport, { ...props, ...change })));
const find = (id: string) => [...mockMounted].find((node) => node.testID === id);
const press = (id: string) => act(async () => find(id)!.onPress!());
const texts = () =>
  [...mockMounted].map((node) => node.children).filter((value) => typeof value === 'string');
const buttons = () => [...mockMounted].filter((node) => node.accessibilityRole === 'button');
const retry = () =>
  [...mockMounted].find((node) => node.a11yLabel === t.retry + ' · ' + t.day.summary);
const customer = 'Aleksandra Kowalska-Nowak';
const service = 'Haircut and intensive hair treatment';

function visit(customer: string, visitId: string): Report {
  return {
    ...empty,
    clients: 1,
    services: 1,
    staff: [
      {
        id: 'm',
        name: 'Maria',
        clients: 1,
        services: 1,
        payments: [],
        settled: null,
        settledAt: null,
        revenueGrosze: 0,
        commissionGrosze: 0,
        serviceCommissionGrosze: 0,
        productCommissionGrosze: 0,
        servicePercent: null,
        productPercent: null,
        monthTopUpGrosze: 0,
        tipsGrosze: 0,
        payoutGrosze: 0,
        netGrosze: null,
        vatGrosze: null,
        purchaseCostGrosze: null,
        productsWithoutCost: null,
        rows: [
          {
            id: visitId,
            visitId,
            source: 'visit',
            time: '13:45',
            customer,
            items: [{ name: service, quantity: 1 }],
            amountGrosze: 23500,
            methods: [],
            note: null,
            paid: false,
          },
        ],
      },
    ],
  };
}

it('keeps an empty team when a retry for an unpaid visit on the previous day finishes last', async () => {
  const next = '2026-12-31';
  let finish!: (data: Report) => void;
  const pending = new Promise<Report>((resolve) => {
    finish = resolve;
  });
  read
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce({ ...empty, clients: 0, date: next });
  await render();
  expect(texts()).toContain(t.error.network);
  expect(find('day-top')).toBeUndefined();
  await act(async () => retry()!.onPress!());
  expect([...mockMounted].some((node) => node.accessibilityRole === 'progressbar')).toBe(true);
  await render({ date: next });
  expect(read.mock.calls.map(([, path]) => path.split('?date=')[1])).toEqual([date, date, next]);
  await press('day-top');
  expect(texts()).toContain(t.accounting.empty);
  await act(async () => finish(visit(customer, 'old')));
  expect(texts()).toContain(t.accounting.empty);
  expect(buttons()).toHaveLength(0);
  expect(retry()).toBeUndefined();
  expect(texts()).not.toContain(t.error.network);
});

it('keeps the specialist open through a failed refresh and replaces the visit on retry', async () => {
  read
    .mockResolvedValueOnce(visit('Anna', 'old'))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(visit(customer, 'new'));
  await render();
  await press('day-top');
  await press('day-staff-m');
  await render({ refresh: 2 });
  expect(texts()).toContain('Anna');
  expect(texts()).toContain(t.error.network);
  await act(async () => retry()!.onPress!());
  expect(read).toHaveBeenCalledTimes(3);
  expect(retry()).toBeUndefined();
  expect(texts()).not.toContain(t.error.network);
  expect(texts()).not.toContain('Anna');
  expect(texts()).toContain(customer);
  await act(async () => buttons()[0]!.onPress!());
  expect(props.onVisit).toHaveBeenCalledWith('new');
});

it('reflows an unpaid specialist visit at 320px when text grows to 200% without reloading', async () => {
  read.mockResolvedValueOnce(visit(customer, 'unpaid'));
  await render();
  await press('day-top');
  expect(texts()).not.toContain(t.accounting.empty);
  await press('day-staff-m');
  const description = () =>
    StyleSheet.flatten(
      [...mockMounted].find((node) =>
        Children.toArray(node.children).some(
          (child) => isValidElement<NodeProps>(child) && child.props.children === customer,
        ),
      )!.style,
    );
  expect(description()?.flexBasis).toBe(110);
  mockFontScale = 2;
  await render();
  expect(read).toHaveBeenCalledTimes(1);
  expect(description()?.flexBasis).toBe('100%');
  expect(StyleSheet.flatten(buttons()[0]!.style)?.flexWrap).toBe('wrap');
  expect(texts()).toEqual(expect.arrayContaining([customer, service, '13:45', words.unpaid]));
  expect([...mockMounted].some((node) => node.accessibilityLabel?.includes('235'))).toBe(true);
  await act(async () => buttons()[0]!.onPress!());
  expect(props.onVisit).toHaveBeenCalledWith('unpaid');
});
