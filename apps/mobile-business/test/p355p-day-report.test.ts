import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { analysisAmount } from '../src/analysis';
import { BusinessApi, type MyAnalysis } from '../src/api';
import { olderReport, type DayReport as Report } from '../src/dayReport';
import { DICTIONARIES } from '../src/i18n';
import { AnalysisScreen } from '../src/screens/AnalysisScreen';
import { DayReport } from '../src/screens/DayReport';

type Control = {
  testID?: string;
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  onPress?: () => void;
};
const mounted = new Set<Control>();
function Control(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return props.children;
}
function Text(props: Control) {
  Control(props);
  return null;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  View: Control,
  Text,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Heading: Text,
  ErrorText: Text,
  Button: Control,
  Pressable: Control,
  Card: Control,
  LoadingCards: Control,
}));
vi.mock('react-native-safe-area-context', () => ({}));
vi.mock('../src/FormScrollView', () => ({ FormScrollView: Control }));
vi.mock('../src/screens/MonthlyGoalSection', () => ({ MonthlyGoalSection: () => null }));
vi.mock('../src/screens/DaySummaryScreen', () => ({
  DaySummaryScreen: ({ hidden, children }: { hidden: boolean; children: ReactNode }) =>
    hidden ? null : children,
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.ru;
const salon = {
  orgId: 'o',
  orgName: 'Org',
  locationId: 'l',
  locationName: 'Salon',
  city: 'Warsaw',
  role: 'owner',
  currency: 'PLN',
} as const;
const date = '2027-01-02';
const empty = {
  ...olderReport(
    { date, scope: 'location', staff: [], payments: [], totalGrosze: 0, ownerShareGrosze: 0 },
    null,
    'PLN',
  ),
  clients: 0,
};
const person = { id: 'a', name: 'Anna' };
const payments = [{ method: 'card' as const, amountGrosze: -1234 }];
const refund: Report = {
  ...empty,
  clients: 1,
  services: 1,
  revenueGrosze: -1234,
  servicesGrosze: -1234,
  payments,
  staff: [
    {
      ...person,
      clients: 1,
      services: 1,
      revenueGrosze: -1234,
      payments,
      settled: null,
      settledAt: null,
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
          id: 'row',
          visitId: 'visit',
          source: 'visit',
          time: '12:30',
          customer: 'Eva',
          items: [],
          amountGrosze: -1234,
          methods: ['card'],
          note: null,
          paid: true,
        },
      ],
    },
  ],
};
const find = (id: string) => [...mounted].find((c) => c.testID === id);
const texts = () =>
  [...mounted].map((c) => (Array.isArray(c.children) ? c.children.join('') : c.children));
const labels = () => [...mounted].map((c) => c.accessibilityLabel);
const press = (control?: Control) => act(async () => control!.onPress!());
const amount = analysisAmount(-1234, 'PLN', 'ru');

function setupDay() {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.fn<() => Promise<unknown>>();
  Object.assign(api, { authed: read });
  const onVisit = vi.fn();
  const open = (day = date, refresh = 0) =>
    act(async () =>
      root.render(
        createElement(DayReport, {
          api,
          salon,
          date: day,
          refresh,
          enabled: true,
          hidden: false,
          refreshProps: {},
          locale: 'ru',
          t,
          onBack: vi.fn(),
          onVisit,
        }),
      ),
    );
  return { read, open, onVisit };
}

it('keeps a refund signed from the salon to the only specialist and opens the linked visit', async () => {
  const { read, open, onVisit } = setupDay();
  read.mockResolvedValueOnce(refund);
  await open();
  expect(find('day-top')?.accessibilityLabel).toContain(amount);
  await press(find('day-top'));
  expect(texts()).toContain(person.name);
  expect(labels()).toContain(amount);
  await press(find('day-staff-a'));
  expect(texts()).toContain('Eva');
  expect(labels()).toContain(amount);
  await press([...mounted].find((c) => c.accessibilityRole === 'button' && c.onPress));
  expect(onVisit).toHaveBeenCalledWith('visit');
  expect(read).toHaveBeenCalledTimes(1);
});

it('keeps the next empty team open when a refresh from the previous specialist page arrives', async () => {
  const { read, open } = setupDay();
  let finish!: (data: Report) => void;
  read
    .mockResolvedValueOnce(refund)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce({ ...empty, date: '2027-01-03' });
  await open();
  await press(find('day-top'));
  await press(find('day-staff-a'));
  await open(date, 1);
  expect(texts()).toContain('Eva');
  await open('2027-01-03', 1);
  expect(texts()).not.toContain('Eva');
  expect(find('day-top')?.accessibilityLabel).toContain(analysisAmount(0, 'PLN', 'ru'));
  await press(find('day-top'));
  expect(texts()).toContain(t.accounting.empty);
  await act(async () => finish(refund));
  expect(texts()).toContain(t.accounting.empty);
  expect(find('day-staff-a')).toBeUndefined();
  expect(labels()).not.toContain(amount);
});

it('rejects an incomplete comparison before showing earnings and recovers the only available return period on retry', async () => {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const previous = {
    from: '2026-12-01',
    to: '2026-12-31',
    servicesGrosze: 0,
    productsGrosze: 0,
    tipsGrosze: 0,
    totalGrosze: 0,
  };
  const report: MyAnalysis = {
    today: date,
    currency: 'PLN',
    staffName: person.name,
    own: false,
    goal: { amountGrosze: null, version: 0 },
    current: {
      ...previous,
      from: '2027-01-01',
      to: date,
      servicesGrosze: -1234,
      totalGrosze: -1234,
    },
    previous,
    previousToDate: { ...previous, to: '2026-12-02' },
    returning: [{ months: 6, clients: 4, returned: 3, percent: 75 }],
  };
  const read = vi
    .spyOn(api, 'myAnalysis')
    .mockResolvedValueOnce({ ...report, previousToDate: null } as unknown as MyAnalysis)
    .mockResolvedValueOnce(report);
  await act(async () =>
    root.render(
      createElement(AnalysisScreen, {
        api,
        salon,
        t,
        locale: 'ru',
        person,
        back: t.day.summary,
        onBack: vi.fn(),
      }),
    ),
  );
  expect(labels()).not.toContain(amount);
  expect(texts()).not.toContain('75%');
  await press([...mounted].find((c) => c.label === t.retry));
  expect(read).toHaveBeenLastCalledWith('o', 'l', person.id, expect.any(AbortSignal));
  expect(labels()).toContain(amount);
  expect(texts()).toContain('75%');
  expect(labels()).toContain(t.analysis.within.six);
  expect(labels()).not.toContain(t.analysis.within.three);
});
