import { expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi, type SalonReport } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { ReportsScreen } from '../src/screens/ReportsScreen';
import { ReportRows, ShowAllLabel } from '../src/screens/ReportList';
import { reportLabels } from '../src/screens/reportLabels';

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
    for (const page of ['services', 'clients', 'stock', 'team', 'products', 'payments'])
      mockActions.set(page, () => open(page));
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
it.each(LOCALES)(
  'retries incomplete and mismatched reports and distinguishes an empty period in %s',
  async (locale) => {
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
    for (const response of [
      { ...empty, to: '2026-12-02' },
      { ...empty, products: null },
      { ...empty, totals: { visits: 0, paid: 0 } },
      { ...empty, weekdays: null },
      empty,
    ]) {
      read.mockResolvedValueOnce(response as unknown as SalonReport);
    }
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
      await retry();
      expect(mockText.has(t.reports.empty)).toBe(true);
      for (const page of ['clients', 'stock', 'team', 'products', 'payments']) {
        mockText.clear();
        await act(async () => mockActions.get(page)!());
        expect(mockText.has(t.error.generic)).toBe(true);
        await act(async () => mockActions.get('‹ ' + t.reports.title)!());
        expect(mockText.has(t.reports.empty)).toBe(true);
      }
      mockText.clear();
      await act(async () => mockActions.get('services')!());
      await retry();
      expect(mockText.has(reportLabels[locale].empty)).toBe(true);
      expect(read).toHaveBeenCalledTimes(5);
    } finally {
      await act(async () => root.unmount());
      Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      Reflect.deleteProperty(globalThis, 'window');
      jest.restoreAllMocks();
    }
  },
);

it.each(LOCALES)(
  'previews five rows with a localized action and accepts missing lists in %s',
  (locale) => {
    const { renderToStaticMarkup } = jest.requireActual<{
      renderToStaticMarkup(node: ReactNode): string;
    }>('react-dom/server');
    const label = reportLabels[locale].showAll;
    expect(label.trim()).not.toBe('');
    const render = (rows: number[]) => {
      mockActions.clear();
      return renderToStaticMarkup(
        createElement(
          ShowAllLabel.Provider,
          { value: label },
          createElement(ReportRows<number>, { rows, children: (n) => String(n) }),
        ),
      );
    };
    expect(render([1, 2, 3, 4, 5, 6])).toBe('12345');
    expect(mockActions.has(label)).toBe(true);
    expect(render([])).toBe('');
    expect(mockActions.size).toBe(0);
    expect(render(null as unknown as number[])).toBe('');
  },
);
