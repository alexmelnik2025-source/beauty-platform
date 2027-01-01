import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type Calendar, type DaySummary } from '../src/api';
import { overview } from '../src/dayOverview';
import { DICTIONARIES } from '../src/i18n';
import { DayReport } from '../src/screens/DayReport';
import { DayCloseButton } from '../src/screens/DaySummaryScreen';

type NodeProps = {
  children?: ReactNode;
  testID?: string;
  accessibilityLabel?: string;
  label?: string;
};
const nodes = new Set<NodeProps>();
function Node(props: NodeProps) {
  useLayoutEffect(() => {
    nodes.add(props);
    return () => {
      nodes.delete(props);
    };
  }, [props]);
  return props.children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  View: Node,
  Text: () => null,
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../src/FormScrollView', () => ({ FormScrollView: Node }));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Pressable: Node,
  Button: Node,
}));
vi.mock('react-native-safe-area-context', () => ({}));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
afterEach(() => {
  vi.unstubAllGlobals();
});

it('keeps the empty day and its current till action when a pre-no-show summary arrives last', async () => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  const date = '2027-01-01';
  const missed = {
    date,
    status: 'no_show',
    paidAt: null,
    priceGrosze: 17500,
    customer: { id: 'c' },
  } as Calendar['appointments'][number];
  const totals = overview([missed], date, true);
  expect(totals).toMatchObject({ visits: 1, arrived: 0, earned: 0 });
  const empty: DaySummary = {
    date,
    scope: 'location',
    staff: [],
    payments: [],
    totalGrosze: 0,
    ownerShareGrosze: 0,
  };
  let finish!: (value: DaySummary) => void;
  const late = new Promise<DaySummary>((resolve) => {
    finish = resolve;
  });
  const authed = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(404, 'legacy'))
    .mockReturnValueOnce(late)
    .mockResolvedValueOnce({
      date,
      scope: 'location',
      currency: 'PLN',
      clients: 0,
      services: totals.arrived,
      revenueGrosze: totals.earned,
      servicesGrosze: 0,
      productsGrosze: 0,
      commissionGrosze: 0,
      payments: [],
      staff: [],
      sale: null,
      net: null,
    });
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  Object.assign(api, { authed });
  const salon = {
    orgId: 'o',
    orgName: 'Org',
    locationId: 'l',
    locationName: 'Salon',
    city: 'Warsaw',
    role: 'manager',
    currency: 'PLN',
  } as const;
  const render = (refresh: number, hidden: boolean, label: string) =>
    act(async () =>
      root.render(
        createElement(
          DayReport,
          {
            api,
            salon,
            date,
            locale: 'en',
            t: DICTIONARIES.en,
            refresh,
            hidden,
            enabled: true,
            refreshProps: {},
            onBack: vi.fn(),
            onVisit: vi.fn(),
          },
          createElement(DayCloseButton, { label, onPress: vi.fn() }),
        ),
      ),
    );
  const find = (id: string) => [...nodes].find((n) => n.testID === id);
  try {
    await render(0, false, 'Before');
    expect(authed).toHaveBeenCalledTimes(2);
    await render(1, true, 'Current');
    expect(find('day-summary-screen')).toMatchObject({
      pointerEvents: 'none',
      'aria-hidden': true,
    });
    const label = find('day-top')?.accessibilityLabel;
    expect(label).toMatch(/Revenue · 0\s*zł/);
    expect(label).toContain('0\u00a0clients · 0\u00a0services');
    await act(async () =>
      finish({
        ...empty,
        totalGrosze: 17500,
        unassignedProductsGrosze: 17500,
        payments: [{ method: 'cash', amountGrosze: 17500 }],
      }),
    );
    await render(1, false, 'Current');
    expect(find('day-summary-screen')).toMatchObject({
      pointerEvents: 'auto',
      'aria-hidden': false,
    });
    expect(find('day-top')?.accessibilityLabel).toBe(label);
    expect([...nodes].map((n) => n.label).filter(Boolean)).toEqual(['Current']);
    expect(authed).toHaveBeenCalledTimes(3);
  } finally {
    act(() => root.unmount());
  }
});
