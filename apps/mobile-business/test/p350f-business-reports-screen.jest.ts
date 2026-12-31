import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi, type SalonReport } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ReportsScreen } from '../src/screens/ReportsScreen';

type Children = { children: ReactNode };
type Action = {
  onPress: () => void;
  accessibilityLabel: string;
  accessibilityState: { selected?: boolean };
};
const mockActions = new Map<string, Action>();
const mockText = new Set<ReactNode>();
const mockStatuses = new Set<ReactNode>();
const mockLabels = new Set<string>();
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  FlatList: ({ ListHeaderComponent }: { ListHeaderComponent: ReactNode }) => ListHeaderComponent,
  View: ({ children, accessibilityLabel }: Children & { accessibilityLabel?: string }) => {
    if (accessibilityLabel) mockLabels.add(accessibilityLabel);
    return children;
  },
  Text: ({ children, role }: Children & { role?: string }) => {
    mockText.add(children);
    if (role === 'status') mockStatuses.add(children);
    return null;
  },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: Children) => children,
  Heading: () => null,
  Pressable: (props: Action) => {
    mockActions.set(props.accessibilityLabel, props);
    return null;
  },
  Button: (props: Action & { label: string }) => {
    mockActions.set(props.label, props);
    return null;
  },
  ErrorText: ({ children }: Children) => {
    mockText.add(children);
    return null;
  },
  LoadingCards: ({ label }: { label: string }) => {
    mockText.add(label);
    return null;
  },
}));
jest.mock('../src/screens/ClientScreen', () => ({}));
jest.mock('../src/screens/ClientsScreen', () => ({}));

const today = '2026-12-31';
const start = '2026-12-01';
const t = DICTIONARIES.ru;
function report(revenueGrosze: number) {
  const count = revenueGrosze ? 1 : 0;
  return {
    from: start,
    to: today,
    scope: 'location',
    location: { currency: 'PLN' },
    totals: { visits: count, paid: count, revenueGrosze },
    staff: [],
    products: { quantity: 0, totalGrosze: 0 },
    deliveries: { quantity: 0 },
    stocktakes: { missingQuantity: 0, extraQuantity: 0 },
    series: [],
  } as unknown as SalonReport;
}

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
const render = () =>
  act(async () =>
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

function clearOutput() {
  mockText.clear();
  mockStatuses.clear();
  mockLabels.clear();
  mockActions.clear();
}

beforeEach(() => {
  clearOutput();
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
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

it('keeps the newest empty month after a month-day-month race, including a late failure', async () => {
  let finishMonth!: (value: SalonReport) => void;
  let failDay!: (reason: Error) => void;
  const read = jest
    .spyOn(api, 'report')
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finishMonth = resolve;
      }),
    )
    .mockReturnValueOnce(
      new Promise((_, reject) => {
        failDay = reject;
      }),
    )
    .mockResolvedValueOnce(report(0));
  await render();
  await act(async () => mockActions.get(t.reports.today)!.onPress());
  expect(mockActions.get(t.reports.today)?.accessibilityState.selected).toBe(true);
  const month = mockActions.get(t.reports.month)!;
  clearOutput();
  await act(async () => month.onPress());
  expect(read.mock.calls.map((call) => call.slice(2, 4))).toEqual([
    [start, today],
    [today, today],
    [start, today],
  ]);
  expect(read.mock.calls.map((call) => call[4]?.aborted)).toEqual([true, true, false]);
  expect(mockActions.get(t.reports.month)?.accessibilityState.selected).toBe(true);
  expect(mockStatuses.has(t.reports.empty)).toBe(true);
  expect(mockText.has('0,00 zł')).toBe(true);
  await act(async () => finishMonth(report(12345)));
  await act(async () => failDay(new Error('offline')));
  expect(mockText.has('123,45 zł')).toBe(false);
  expect(mockActions.has(t.day.refresh)).toBe(false);
});

it('rejects a series point missing its amount and retries once with exact, wrappable grosze', async () => {
  const partial = { ...report(12345), series: [{ key: today }] };
  const read = jest
    .spyOn(api, 'report')
    .mockResolvedValueOnce(partial as unknown as SalonReport)
    .mockResolvedValueOnce(report(Number.MAX_SAFE_INTEGER));
  await render();
  expect(mockText.has(t.error.generic)).toBe(true);
  expect(mockText.has('123,45 zł')).toBe(false);
  expect(mockStatuses.has(t.reports.empty)).toBe(false);
  const retry = mockActions.get(t.day.refresh)!;
  clearOutput();
  await act(async () => {
    retry.onPress();
    retry.onPress();
  });
  expect(read).toHaveBeenCalledTimes(2);
  const amount = '90 071 992 547 409,91 zł';
  expect(mockText.has(amount)).toBe(true);
  expect([...mockLabels].some((label) => label.endsWith(' · ' + amount))).toBe(true);
  expect(mockActions.has(t.reports.byService + ' · ' + amount)).toBe(true);
  expect(mockText.has(t.error.generic)).toBe(false);
});

it('cancels a pending retry on exit and ignores the report that arrives afterwards', async () => {
  let finish!: (value: SalonReport) => void;
  const read = jest
    .spyOn(api, 'report')
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
  await render();
  const retry = mockActions.get(t.day.refresh)!;
  clearOutput();
  await act(async () => retry.onPress());
  expect(mockText.has(t.loading)).toBe(true);
  expect(mockStatuses.has(t.reports.empty)).toBe(false);
  const signal = read.mock.calls[1]![4];
  expect(signal?.aborted).toBe(false);
  await act(async () => root.render(null));
  expect(signal?.aborted).toBe(true);
  await act(async () => finish(report(0)));
  expect(mockStatuses.has(t.reports.empty)).toBe(false);
});
