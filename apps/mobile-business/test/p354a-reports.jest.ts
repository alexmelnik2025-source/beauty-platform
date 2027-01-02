import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type SalonReport } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { ReportsScreen } from '../src/screens/ReportsScreen';
import { reportLabels } from '../src/screens/reportLabels';

type Touch = { nativeEvent: { pageX: number; locationX: number } };
type NodeProps = {
  testID?: string;
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
  onPress?: () => void;
  onLayout?: (e: { nativeEvent: { layout: { width: number } } }) => void;
  onStartShouldSetResponderCapture?: (e: Touch) => boolean;
  onResponderGrant?: (e: Touch) => void;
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
function mockList<T>({
  ListHeaderComponent,
  data,
  renderItem,
  keyExtractor,
}: {
  ListHeaderComponent?: ReactNode;
  data: T[];
  renderItem: (row: { item: T; index: number }) => ReactNode;
  keyExtractor: (item: T, index: number) => string;
}) {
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
jest.mock('../src/screens/CommissionsSection', () => ({ CommissionsSection: () => null }));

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
const back = '‹ ' + t.reports.title;
function report(amounts: number[], extra: Record<string, unknown> = {}) {
  const visits = amounts.length;
  const revenueGrosze = amounts.reduce((sum, n) => sum + n, 0);
  return {
    from: start,
    to: today,
    scope: 'location',
    location: { currency: 'PLN' },
    amounts: {
      turnoverGrosze: revenueGrosze,
      commissionsGrosze: 0,
      tipsDueGrosze: 0,
      payoutGrosze: 0,
    },
    totals: {
      visits,
      paid: visits,
      revenueGrosze,
      clients: visits,
      newClients: visits,
      online: 0,
      noShow: 0,
      cancelledByClient: 0,
      cancelledBySalon: 0,
    },
    staff: amounts.map((revenueGrosze, i) => ({
      id: String(i),
      displayName: 'Person ' + i,
      revenueGrosze,
      completed: 1,
      noShow: 0,
      cancelledByClient: 0,
      cancelledBySalon: 0,
    })),
    products: { quantity: 0, totalGrosze: 0 },
    deliveries: { quantity: 0 },
    stocktakes: { missingQuantity: 0, extraQuantity: 0 },
    series: [],
    payouts: [],
    tips: { staff: [], totalGrosze: 0 },
    ...extra,
  } as unknown as SalonReport;
}

it('moves from an empty day to one specialist, then reloads the team without losing the overview', async () => {
  const read = jest
    .spyOn(api, 'report')
    .mockResolvedValueOnce(report([]))
    .mockResolvedValueOnce(report([], { from: today }))
    .mockResolvedValueOnce(report([1234], { tips: undefined }))
    .mockResolvedValueOnce(report([1234]));
  await render();
  await press('report-tab-today');
  expect(texts()).toContain(t.reports.empty);
  await press('report-open-team');
  expect(texts()).toContain(labels.empty);
  await press(back);
  await press('report-tab-thisMonth');
  expect(find('report-open-team')?.accessibilityLabel).toContain('1 ' + labels.staff[0]);
  expect(texts()).toContain('12,34 zł');
  await press('report-open-team');
  expect(texts()).toContain(t.error.generic);
  expect(find('report-payout-0')).toBeUndefined();
  await press(t.day.refresh);
  expect(texts()).not.toContain(t.error.generic);
  expect(texts()).toContain('Person 0');
  expect(find(labels.showAll)).toBeUndefined();
  await press(back);
  expect(texts()).toContain('12,34 zł');
  expect(read.mock.calls.map((call) => call.slice(2, 4))).toEqual([
    [start, today],
    [today, today],
    [start, today],
    [start, today],
  ]);
});

it('expands ranked staff independently of tips and starts a fresh preview on return', async () => {
  const amounts = [100, 200, 300, 400, 500, 600, 700];
  const read = jest.spyOn(api, 'report').mockResolvedValue(
    report(amounts, {
      tips: {
        totalGrosze: 700,
        staff: amounts.map((_, i) => ({
          id: String(i),
          displayName: 'Tip ' + i,
          visits: 1,
          tipsGrosze: 100,
        })),
      },
    }),
  );
  await render();
  expect(find('report-open-team')?.accessibilityLabel).toContain('7 ' + labels.staff[2]);
  await press('report-open-team');
  const people = () => texts().filter((name) => name.startsWith('Person'));
  expect(people()).toEqual(['Person 6', 'Person 5', 'Person 4', 'Person 3', 'Person 2']);
  await press(labels.showAll);
  expect(people()).toHaveLength(7);
  expect(texts()).not.toContain('Tip 6');
  await press(labels.showAll);
  expect(texts()).toContain('Tip 6');
  expect(find(labels.showAll)).toBeUndefined();
  await press(back);
  await press('report-open-team');
  expect(people()).toHaveLength(5);
  expect(texts()).not.toContain('Tip 6');
  expect(read).toHaveBeenCalledTimes(1);
});

it('selects a refund on a 320 px screen and ignores its late daily response inside the new team', async () => {
  const day = '2026-12-02';
  let finish!: (value: SalonReport) => void;
  const read = jest
    .spyOn(api, 'report')
    .mockResolvedValueOnce(
      report([5000, -1234, 1000], {
        series: [
          { key: start, revenueGrosze: 5000 },
          { key: day, revenueGrosze: -1234 },
          { key: today, revenueGrosze: 1000 },
        ],
      }),
    )
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(report([8765], { from: today }));
  await render();
  expect(texts()).toContain('47,66 zł');
  const plot = find(t.reports.chartDays)!;
  const first = [...mounted].find(
    (p) => p.onStartShouldSetResponderCapture && p.accessibilityLabel?.endsWith('50,00 zł'),
  )!;
  // 320 px viewport with a 32 px inset on each side.
  plot.onLayout!({ nativeEvent: { layout: { width: 256 } } });
  first.onStartShouldSetResponderCapture!({ nativeEvent: { pageX: 36, locationX: 4 } });
  await act(async () => plot.onResponderGrant!({ nativeEvent: { pageX: 190, locationX: 158 } }));
  expect(texts()).toContain('-12,34 zł');
  await press(labels.openDay);
  expect(read.mock.calls[1]?.slice(2, 4)).toEqual([day, day]);
  await press('report-tab-today');
  expect(read.mock.calls[1]?.[4]?.aborted).toBe(true);
  await press('report-open-team');
  expect(find('report-payout-0')).toBeDefined();
  await act(async () => finish(report([-1234], { from: day, to: day })));
  expect(texts()).toContain('87,65 zł');
  expect(texts()).not.toContain('-12,34 zł');
  await press(back);
  expect(find('report-tab-today')?.accessibilityState?.selected).toBe(true);
  expect(texts()).toContain('87,65 zł');
});

it('keeps returned clients distinct from future bookings across clients and team', async () => {
  const read = jest.spyOn(api, 'report').mockResolvedValue(
    report([100, 200, 300], {
      topClients: [],
      rebooking: { clients: 0 },
      newcomers: { clients: 3, returned: 1, booked: 2, percent: 33, staff: [] },
      returnInterval: { intervals: 1, medianDays: 17, averageDays: 17, staff: [] },
      marketing: { clients: 0 },
      cancelNotice: { cancelled: 0 },
      leadTime: { visits: 0 },
      channels: { online: 0 },
    }),
  );
  await render();
  await press('report-open-clients');
  const summary = fill(t.reports.newcomersCount, { returned: '1', booked: '2', clients: '3' });
  expect(texts()).toContain(summary);
  expect(texts()).toContain(
    fill(t.reports.returnIntervalCount, { median: '17', average: '17', n: '1' }),
  );
  await press(back);
  await press('report-open-team');
  expect(texts()).not.toContain(summary);
  expect(texts()).toContain('Person 2');
  expect(read).toHaveBeenCalledTimes(1);
});
