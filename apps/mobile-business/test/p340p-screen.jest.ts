import { expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi, type SalonReport } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ReportsScreen } from '../src/screens/ReportsScreen';

const mockText = new Set<ReactNode>();
const mockActions = new Map<string, () => void>();
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  FlatList: ({ ListHeaderComponent }: { ListHeaderComponent: ReactNode }) => ListHeaderComponent,
  View: ({ children }: { children: ReactNode }) => children,
  Text: ({ children }: { children: ReactNode }) => {
    mockText.add(children);
    return null;
  },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => {
    mockActions.set(label, onPress);
    return null;
  },
  ErrorText: ({ children }: { children: ReactNode }) => {
    mockText.add(children);
    return null;
  },
  Pressable: () => null,
  Heading: () => null,
  LoadingCards: () => null,
}));
jest.mock('../src/screens/ClientScreen', () => ({}));
jest.mock('../src/screens/ClientsScreen', () => ({}));
jest.mock('../src/screens/ReportOverview', () => ({
  reportTitles: () => ({ services: 'Services' }),
  ReportOverview: ({ open }: { open: (page: string) => void }) => {
    mockActions.set('services', () => open('services'));
    return null;
  },
}));

const today = '2026-12-01';
const empty = {
  from: today,
  to: today,
  scope: 'location',
  location: { currency: 'PLN' },
  totals: { visits: 0, paid: 0, revenueGrosze: 0 },
  staff: [],
  products: { totalGrosze: 0 },
  deliveries: { quantity: 0 },
  stocktakes: { missingQuantity: 0, extraQuantity: 0 },
  weekdays: [],
  busyHours: [],
  days: [],
  unbookedServices: [],
  discounts: { totalGrosze: 0 },
  occupancy: { staff: [] },
};

it('rejects chart dates outside the period, retries once and cancels on exit', async () => {
  const locale = 'en';
  const { createRoot } = jest.requireActual<{
    createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
  }>('react-dom/client');
  const root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const t = DICTIONARIES[locale];
  const read = jest.spyOn(api, 'report');

  const point = (key: string) =>
    ({
      ...empty,
      granularity: 'day',
      series: [{ key, revenueGrosze: 100 }],
    }) as unknown as SalonReport;
  let finish!: (value: SalonReport) => void;
  read
    .mockResolvedValueOnce(point('2026-11-30'))
    .mockResolvedValueOnce(point('2026-12-32'))
    .mockResolvedValueOnce({
      ...point(today),
      days: [{ date: '2026-11-30', completed: 1, revenueGrosze: 100 }],
    } as SalonReport)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  mockText.clear();
  mockActions.clear();
  try {
    await act(async () =>
      root.render(
        createElement(ReportsScreen, {
          api,
          t,
          today,
          locale,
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
    const retry = async () => {
      expect(mockText.has(t.error.generic)).toBe(true);
      expect(mockText.has(t.reports.empty)).toBe(false);
      const refresh = mockActions.get(t.day.refresh)!;
      mockText.clear();
      await act(async () => {
        refresh();
        refresh();
      });
    };

    await retry();
    await retry();
    expect(mockText.has(t.reports.empty)).toBe(true);
    mockText.clear();
    await act(async () => mockActions.get('services')!());
    mockActions.delete('services');
    await retry();
    expect(read).toHaveBeenCalledTimes(4);
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    Reflect.deleteProperty(globalThis, 'window');
  }
  expect(read.mock.calls[3]![4]?.aborted).toBe(true);
  await act(async () => finish(point(today)));
  expect(mockActions.has('services')).toBe(false);
});
