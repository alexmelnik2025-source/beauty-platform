import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type SalonReport } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ReportsScreen } from '../src/screens/ReportsScreen';
import { reportLabels } from '../src/screens/reportLabels';

type NodeProps = {
  style?: { flexWrap?: string; maxWidth?: string };
  numberOfLines?: number;
  role?: string;
  testID?: string;
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
  onPress?: () => void;
};

// Track mounted controls only, including memoized rows that survive a period change.
const mounted = new Set<NodeProps>();
function mockNode(props: NodeProps) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return props.children;
}
function mockText(props: NodeProps) {
  mockNode(props);
  return null;
}
let refresh: { refreshing: boolean; onRefresh: () => void };
function mockList<T>({
  refreshControl,
  ListHeaderComponent,
  data,
  renderItem,
  keyExtractor,
}: {
  ListHeaderComponent?: ReactNode;
  refreshControl?: { props: typeof refresh };
  data: T[];
  renderItem: (row: { item: T; index: number }) => ReactNode;
  keyExtractor: (item: T, index: number) => string;
}) {
  if (refreshControl) refresh = refreshControl.props;
  return [
    createElement(Fragment, { key: 'header' }, ListHeaderComponent),
    ...data.map((item, index) =>
      createElement(Fragment, { key: keyExtractor(item, index) }, renderItem({ item, index })),
    ),
  ];
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  FlatList: mockList,
  View: mockNode,
  Text: mockText,
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: mockNode,
  Heading: mockText,
  Pressable: mockNode,
  Button: mockText,
  ErrorText: mockText,
  LoadingCards: mockText,
}));
jest.mock('../src/screens/ClientScreen', () => ({}));
jest.mock('../src/screens/ClientsScreen', () => ({}));

const t = DICTIONARIES.ru;
const labels = reportLabels.ru;
const today = '2026-12-03';
const start = '2026-12-01';
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {}, innerWidth: 320 },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.deleteProperty(globalThis, 'window');
  jest.restoreAllMocks();
});
function render() {
  return act(async () =>
    root.render(
      createElement(ReportsScreen, {
        api,
        t,
        today,
        locale: 'ru',
        timeZone: 'Europe/Warsaw',
        onBack: jest.fn(),
        salon: {
          orgId: 'org',
          locationId: 'loc',
          role: 'owner',
          currency: 'PLN',
          city: '',
          locationName: 'Salon',
          orgName: 'Org',
        },
      }),
    ),
  );
}
function find(key: string) {
  return [...mounted].find(
    (p) => p.testID === key || p.label === key || p.accessibilityLabel === key,
  );
}
function press(key: string) {
  const button = find(key);
  if (!button?.onPress) throw new Error('Missing button ' + key);
  return act(async () => button.onPress!());
}
const texts = () =>
  [...mounted].map((p) => p.children).filter((value) => typeof value === 'string');

function report(
  from = start,
  revenueGrosze = 0,
  stocktakes = { missingQuantity: 0, extraQuantity: 0 },
) {
  const visits = revenueGrosze ? 1 : 0;
  return {
    from,
    to: today,
    scope: 'location',
    location: { currency: 'PLN' },
    totals: { visits, paid: visits, revenueGrosze },
    staff: [],
    products: { quantity: 0, totalGrosze: 0 },
    deliveries: { quantity: 0 },
    writeOffs: { quantity: 0 },
    stocktakes,
  } as unknown as SalonReport;
}
const statuses = () => [...mounted].filter((p) => p.role === 'status').map((p) => p.children);

it('replaces an empty stock period in place after a failed refresh and retry at 320 px', async () => {
  const stock = {
    missingQuantity: 1,
    extraQuantity: 1,
    missingGrosze: Number.MAX_SAFE_INTEGER,
    extraGrosze: 0,
    items: [
      { name: 'A', missing: 1, missingGrosze: Number.MAX_SAFE_INTEGER, extra: 0 },
      { name: 'B', extra: 1, extraGrosze: 0, missing: 0 },
    ],
  };
  const read = jest
    .spyOn(api, 'report')
    .mockResolvedValueOnce(report())
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(report(start, 0, stock));
  await render();
  expect(statuses()).toContain(t.reports.empty);
  await press('report-open-stock');
  expect(statuses()).toEqual([labels.empty]);
  expect(find('report-stock-totals')).toBeUndefined();
  await act(async () => refresh.onRefresh());
  expect(texts()).toContain(t.error.network);
  expect(statuses()).toEqual([labels.empty]);
  await press(t.day.refresh);
  expect(read.mock.calls.map((call) => call.slice(2, 4))).toEqual([
    [start, today],
    [start, today],
    [start, today],
  ]);
  expect(texts()).not.toContain(t.error.network);
  expect(find(t.day.refresh)).toBeUndefined();
  expect(statuses()).toEqual([]);
  expect(find('report-stocktakes')).toBeDefined();
  expect(find('report-stock-totals')?.style).toMatchObject({ flexWrap: 'wrap' });
  for (const amount of ['0,00 zł', '90 071 992 547 409,91 zł']) {
    const text = [...mounted].find((p) => p.children === amount);
    expect(text?.style).toMatchObject({ maxWidth: '100%' });
    expect(text?.numberOfLines).toBeUndefined();
  }
});

it('keeps the day loading when the old month refresh finishes before the day request', async () => {
  let finishMonth!: (value: SalonReport) => void;
  let finishDay!: (value: SalonReport) => void;
  const read = jest
    .spyOn(api, 'report')
    .mockResolvedValueOnce(report(start, 12345))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finishMonth = resolve;
      }),
    )
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finishDay = resolve;
      }),
    );
  await render();
  await act(async () => refresh.onRefresh());
  expect(refresh.refreshing).toBe(true);
  expect(texts()).toContain('123,45 zł');
  await press('report-tab-today');
  expect(find('report-tab-today')?.accessibilityState?.selected).toBe(true);
  expect(read.mock.calls[1]![4]?.aborted).toBe(true);
  expect(read.mock.calls[2]!.slice(2, 4)).toEqual([today, today]);
  expect(texts()).not.toContain('123,45 zł');
  await act(async () => finishMonth(report(start, 78900)));
  expect(texts()).not.toContain('789,00 zł');
  expect(refresh.refreshing).toBe(true);
  expect(find(t.loading)).toBeDefined();
  expect(statuses()).toEqual([]);
  await act(async () => refresh.onRefresh());
  expect(read).toHaveBeenCalledTimes(3);
  await act(async () => finishDay(report(today)));
  expect(refresh.refreshing).toBe(false);
  expect(find(t.loading)).toBeUndefined();
  expect(statuses()).toEqual([t.reports.empty]);
  expect(texts()).toContain('0,00 zł');
});
