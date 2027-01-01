import { expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi, type SalonReport } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ReportsScreen } from '../src/screens/ReportsScreen';
import * as labels from '../src/screens/reportLabels';

const mockButtons = new Map<string, () => void>();
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  FlatList: ({ ListHeaderComponent }: { ListHeaderComponent: ReactNode }) => ListHeaderComponent,
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => {
    mockButtons.set(label, onPress);
    return null;
  },
  Pressable: ({
    accessibilityLabel,
    onPress,
  }: {
    accessibilityLabel: string;
    onPress: () => void;
  }) => {
    mockButtons.set(accessibilityLabel, onPress);
    return null;
  },
  Card: () => null,
  Heading: () => null,
  LoadingCards: () => null,
}));
jest.mock('../src/screens/ClientScreen', () => ({}));
jest.mock('../src/screens/ClientsScreen', () => ({}));
jest.mock('../src/screens/CommissionsSection', () => ({ CommissionsSection: () => null }));
jest.mock('../src/screens/ReportPeriodForm', () => ({
  ReportPeriodForm: ({
    range,
    onPress,
  }: {
    range: { from: string; to: string };
    onPress: (side: string) => void;
  }) => {
    mockButtons.set(`${range.from}/${range.to}`, () => onPress('from'));
    return null;
  },
}));
jest.mock('../src/screens/ReportPeriodSheet', () => ({
  ReportPeriodSheet: ({ open }: { open: string }) => {
    mockButtons.set('sheet ' + open, () => {});
    return null;
  },
}));

it('reads each period once, ignores late data and reuses the summary while editing dates', async () => {
  // Only component effects and button handlers are needed. No host nodes are rendered.
  const { createRoot } = jest.requireActual<{
    createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
  }>('react-dom/client');
  const root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const today = '2026-12-22';
  const t = DICTIONARIES.pl;
  let release!: (report: SalonReport) => void;
  const old = new Promise<SalonReport>((resolve) => {
    release = resolve;
  });
  const current = {
    from: today,
    to: today,
    scope: 'location',
    location: { currency: 'PLN' },
    totals: { visits: 1, paid: 1, revenueGrosze: 100 },
    staff: [],
    weekdays: [],
    payments: [],
    tips: { totalGrosze: 0, staff: [] },
    products: { quantity: 0, totalGrosze: 0 },
    writeOffs: { quantity: 0 },
    deliveries: { quantity: 0 },
    stocktakes: { missingQuantity: 0, extraQuantity: 0 },
    idleProducts: { items: [] },
    giftVouchers: { sold: 0 },
    discounts: { totalGrosze: 0 },
    tillCloses: { days: [] },
    series: [],
    servicesRanking: { best: [], worst: [], unsold: [] },
    payouts: [],
    ownerEarningsGrosze: 100,
  } as unknown as SalonReport;
  const read = jest.spyOn(api, 'report').mockReturnValueOnce(old).mockResolvedValue(current);
  const counts = jest.spyOn(labels, 'reportCount');
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  try {
    await act(async () =>
      root.render(
        createElement(ReportsScreen, {
          api,
          t,
          today,
          locale: 'pl',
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
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => mockButtons.get(t.reports.today)!());
    expect(read.mock.calls.map((call) => call.slice(2, 4))).toEqual([
      ['2026-12-01', today],
      [today, today],
    ]);
    expect(read.mock.calls[0]![4]?.aborted).toBe(true);
    expect(counts).toHaveBeenCalledWith('pl', 'paid', 1);
    expect(counts).toHaveBeenCalledTimes(2);
    await act(async () => release({ ...current, from: '2026-12-01' }));
    const edit = mockButtons.get(t.reports.custom)!;
    mockButtons.clear();
    await act(async () => edit());
    // «Okres» keeps the same day and shows its two dates; the calendar over them reads nothing.
    const dates = mockButtons.get(`${today}/${today}`)!;
    await act(async () => dates());
    expect(mockButtons.has('sheet from')).toBe(true);
    expect(counts).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    Reflect.deleteProperty(globalThis, 'window');
    jest.restoreAllMocks();
  }
});
