import React, { act, createElement as h, type ReactNode } from 'react';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { CalendarNavigation } from '../src/calendarNavigation';
import { DICTIONARIES } from '../src/i18n';
import { ClientsScreen } from '../src/screens/ClientsScreen';
import { MyShopScreen } from '../src/screens/MyShopScreen';
import { ReportsScreen } from '../src/screens/ReportsScreen';
import { WeekScreen } from '../src/screens/WeekScreen';

// React 19 silently drops updates after unmount. Observe the dispatch itself,
// keeping React's real state, stable setter identity and effect cleanup.
const lateUpdate = vi.hoisted(() => vi.fn());
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof React>();
  return {
    ...react,
    useState(initial: unknown) {
      const [value, set] = react.useState(initial);
      const mounted = react.useRef(true);
      react.useLayoutEffect(() => {
        mounted.current = true;
        return () => {
          mounted.current = false;
        };
      }, []);
      const update = react.useCallback(
        (next: unknown) => {
          if (!mounted.current) lateUpdate(next);
          set(next);
        },
        [set],
      );
      return [value, update];
    },
  };
});

let visible: unknown;
function Rows({ data }: { data: unknown }) {
  React.useLayoutEffect(() => {
    visible = data;
    return () => {
      visible = undefined;
    };
  }, [data]);
  return null;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  FlatList: Rows,
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  Pressable: () => null,
}));
vi.mock('../src/screens/LoadGrid', () => ({
  LoadGrid: ({ days }: { days: unknown }) => h(Rows, { data: days }),
}));
vi.mock('../src/screens/ProductListSection', () => ({ ProductListSection: () => null }));
vi.mock('../src/screens/CounterSaleScreen', () => ({}));
vi.mock('../src/screens/ShopSettingsScreen', () => ({}));
vi.mock('../src/screens/ShopOrdersScreen', () => ({}));
vi.mock('../src/share', () => ({ shareCsv: vi.fn() }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');

const today = '2026-12-28';
const timeZone = 'Europe/Warsaw';
const calendar = {
  from: today,
  to: '2027-01-03',
  location: { id: 'loc', name: 'Salon', currency: 'PLN', timezone: timeZone, slotStepMinutes: 15 },
  staff: [],
  appointments: [],
  timeOff: [],
  blocks: [],
};
const clients = [{ id: 'client', name: 'Anna', tags: [] }];

for (const method of ['calendarRange', 'customers', 'report', 'products'] as const) {
  it.each(['success', 'failure'])(
    'ignores a late ' + method + ' %s after navigating away',
    async (outcome) => {
      vi.stubGlobal('React', React);
      vi.stubGlobal('window', { HTMLIFrameElement: class {} });
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      const root = createRoot({
        nodeType: 11,
        addEventListener: vi.fn(),
        ownerDocument: { addEventListener: vi.fn() },
      });
      onTestFinished(() => {
        act(() => root.unmount());
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
      });
      lateUpdate.mockClear();
      const error = vi.spyOn(console, 'error');
      const warn = vi.spyOn(console, 'warn');
      let resolve!: (value: unknown) => void;
      let reject!: (error: Error) => void;
      const pending = new Promise((ok, fail) => {
        resolve = ok;
        reject = fail;
      });
      // Deliberately ignore cancellation, as a response may already be in flight.
      const read = vi.fn((..._args: unknown[]) => pending);
      const api = {
        calendarRange: async () => calendar,
        customers: async () => clients,
        customerTags: async () => ({ tags: [] }),
        customerSegments: async () => ({}),
        [method]: read,
      } as unknown as BusinessApi;
      const props = {
        api,
        locale: 'en' as const,
        t: DICTIONARIES.en,
        today,
        timeZone,
        onBack: vi.fn(),
        salon: {
          orgId: 'org',
          locationId: 'loc',
          orgName: 'Org',
          locationName: 'Salon',
          city: '',
          role: 'owner' as const,
          currency: 'PLN',
        },
      };
      const week = h(CalendarNavigation, {
        timeZone,
        children: h(WeekScreen, {
          ...props,
          date: today,
          viewport: { current: null },
          renderGrid: () => null,
          onOpenDay: vi.fn(),
        }),
      });
      const screens = {
        calendarRange: week,
        customers: h(ClientsScreen, props),
        report: h(ReportsScreen, props),
        products: h(MyShopScreen, { ...props, canEdit: true, mayFindClients: true }),
      };
      await act(async () => root.render(screens[method]));
      expect(read).toHaveBeenCalledTimes(1);
      const args = read.mock.calls[0]!;
      const signal = args.find((arg) => arg instanceof AbortSignal);
      if (method !== 'calendarRange') expect(signal?.aborted).toBe(false);

      const toClients = method === 'calendarRange';
      await act(async () => root.render(toClients ? screens.customers : week));
      if (!toClients) expect(signal?.aborted).toBe(true);
      const before = visible;
      if (toClients) expect(before).toEqual(clients);
      else expect(before).toHaveLength(7);

      await act(async () => {
        if (outcome === 'failure') return reject(new Error('late failure'));
        resolve(
          {
            calendarRange: calendar,
            customers: clients,
            products: { products: [{ id: 'p', name: 'Shampoo' }], sold30Days: [], reserved: [] },
            report: {
              from: args[2],
              to: args[3],
              scope: 'location',
              location: calendar.location,
              staff: [],
              totals: { visits: 1, paid: 1, revenueGrosze: 100 },
              products: { totalGrosze: 0 },
              stocktakes: { extraQuantity: 0, missingQuantity: 0 },
              deliveries: { quantity: 0 },
            },
          }[method],
        );
      });
      expect(visible).toBe(before);
      expect(lateUpdate).not.toHaveBeenCalled();
      expect(props.onBack).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    },
  );
}
