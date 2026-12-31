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
import { olderReport } from '../src/dayReport';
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
const sales = {
  ...empty,
  revenueGrosze: 77700,
  productsGrosze: 77700,
  sale: {
    revenueGrosze: 77700,
    payments: [],
    quantity: null,
    rows: null,
    netGrosze: null,
    vatGrosze: null,
    purchaseCostGrosze: null,
    productsWithoutCost: null,
  },
};
const read = jest.fn<() => Promise<unknown>>();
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

it('clears the last sale and its details when a refresh returns an empty day', async () => {
  read.mockResolvedValueOnce(sales).mockResolvedValueOnce(empty);
  await render();
  await press('day-top');
  await press('day-sale-card');
  expect(texts()).toContain(words.saleNote);
  await render({ refresh: 2 });
  expect(texts()).toContain(t.accounting.empty);
  expect(texts()).not.toContain(words.saleNote);
  expect(buttons()).toHaveLength(0);
});

it('keeps a sale without a client count, quantity or receipt list distinct from an empty day', async () => {
  read.mockResolvedValue({ ...sales, clients: undefined });
  await render();
  const top = find('day-top')!;
  expect(top.accessibilityRole).toBe('button');
  expect(top.accessibilityLabel).toContain('777');
  expect(top.accessibilityLabel).toContain('0\u00a0' + words.serviceForms[2]);
  expect(top.accessibilityLabel).not.toContain(words.clientForms[2]);
  await press('day-top');
  expect(texts()).not.toContain(t.accounting.empty);
  expect(texts().join(' ')).not.toContain(words.inSalon.replace('{n}', '').trim());
  await press('day-sale-card');
  expect(texts()).not.toContain(words.sold);
  expect(texts()).toContainEqual(expect.stringContaining('777'));
});

it('drops open sale details and ignores a late refresh failure while the next day loads', async () => {
  let fail!: (error: Error) => void;
  let finish!: (data: typeof empty) => void;
  const next = { ...empty, date: '2026-12-31', clients: 2 };
  read
    .mockResolvedValueOnce(sales)
    .mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      }),
    )
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
  await render();
  await press('day-top');
  await press('day-sale-card');
  await render({ refresh: 2 });
  expect(texts()).toContain(words.saleNote);
  await render({ date: next.date, refresh: 2 });
  expect(texts()).not.toContain(words.saleNote);
  expect(texts().join(' ')).not.toContain('777');
  await act(async () => fail(new Error('offline')));
  expect([...mockMounted]).toContainEqual(
    expect.objectContaining({
      accessibilityRole: 'progressbar',
      accessibilityLabel: t.day.summary + ': ' + t.loading,
    }),
  );
  expect([...mockMounted].some((node) => node.onPress)).toBe(false);
  await act(async () => finish(next));
  expect(find('day-top')?.accessibilityLabel).toContain('2\u00a0' + words.clientForms[1]);
  expect(texts()).not.toContain(t.loading);
});

it('retries an incomplete sale once on double press and opens the recovered sale', async () => {
  read
    .mockResolvedValueOnce({ ...sales, sale: { ...sales.sale, payments: undefined } })
    .mockResolvedValue(sales);
  await render();
  expect(find('day-top')).toBeUndefined();
  const retry = [...mockMounted].find(
    (node) => node.a11yLabel === t.retry + ' · ' + t.day.summary,
  )!.onPress!;
  await act(async () => {
    retry();
    retry();
  });
  expect(read).toHaveBeenCalledTimes(2);
  await press('day-top');
  expect(find('day-sale-card')?.accessibilityRole).toBe('button');
});

it.each([1, 2])(
  'wraps the sale description at 320px with font scale %i and opens only linked visits',
  async (scale) => {
    mockFontScale = scale;
    const title = 'Professional moisturizing shampoo';
    const row = {
      time: '12:00',
      items: [{ name: title, quantity: 1 }],
      amountGrosze: 50000,
      customer: 'Anna',
      paid: false,
    };
    read.mockResolvedValue({
      ...sales,
      sale: {
        ...sales.sale,
        rows: [
          { ...row, id: 'a', visitId: 'visit-1', source: 'visit' },
          {
            ...row,
            id: 'b',
            visitId: null,
            source: 'counter',
            customer: null,
            amountGrosze: 27700,
            items: [{ name: 'Gel', quantity: 1 }],
          },
        ],
      },
    });
    await render();
    await press('day-top');
    await press('day-sale-card');
    const description = [...mockMounted].find((node) =>
      Children.toArray(node.children).some(
        (child) => isValidElement<NodeProps>(child) && child.props.children === title,
      ),
    );
    expect(StyleSheet.flatten(description!.style)?.flexBasis).toBe(scale === 2 ? '100%' : 110);
    expect(texts()).toContain(words.street);
    expect(texts()).toContain(words.unpaid);
    expect(buttons()).toHaveLength(1);
    await act(async () => buttons()[0]!.onPress!());
    expect(props.onVisit).toHaveBeenCalledWith('visit-1');
  },
);
