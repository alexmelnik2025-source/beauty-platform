import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { olderReport, type DayReport as Report, type ReportPerson } from '../src/dayReport';
import { DICTIONARIES } from '../src/i18n';
import { DayReport } from '../src/screens/DayReport';
import type { DaySummaryScreen } from '../src/screens/DaySummaryScreen';

type Layer = Parameters<typeof DaySummaryScreen>[0];
let mockLayer: Layer;
const mockActions = new Map<string, () => void>();
const mockTexts: ReactNode[] = [];
function mockContainer({ children }: { children: ReactNode }) {
  return children;
}
jest.mock('../src/screens/DaySummaryScreen', () => ({
  DaySummaryScreen: (props: Layer) => {
    if (props.hidden) return null;
    mockLayer = props;
    mockActions.clear();
    mockTexts.length = 0;
    return props.children;
  },
}));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: mockContainer,
  Text: ({ children }: { children: ReactNode }) => {
    mockTexts.push(children);
    return null;
  },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
jest.mock('react-native-safe-area-context', () => ({}));
jest.mock('../src/ui', () => ({
  BusinessNetworkContext: jest.requireActual<typeof import('react')>('react').createContext(null),
  colors: {},
  Card: mockContainer,
  ErrorText: ({ children }: { children: ReactNode }) => {
    mockTexts.push(children);
    return null;
  },
  Button: ({ a11yLabel, onPress }: { a11yLabel: string; onPress: () => void }) => {
    mockActions.set(a11yLabel, onPress);
    return null;
  },
  Pressable: ({
    testID,
    onPress,
    children,
  }: {
    testID?: string;
    onPress: () => void;
    children: ReactNode;
  }) => {
    if (testID) mockActions.set(testID, onPress);
    return children;
  },
}));

const date = '2026-12-31';
const t = DICTIONARIES.ru;
const empty = olderReport(
  { date, scope: 'location', staff: [], payments: [], totalGrosze: 0, ownerShareGrosze: 0 },
  null,
  'PLN',
);
function person(id: string): ReportPerson {
  return {
    id,
    name: 'Anna',
    clients: 1,
    services: 1,
    settled: false,
    settledAt: null,
    rows: null,
    payments: [],
    revenueGrosze: 10000,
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
  };
}
const read = jest.fn<() => Promise<Report>>();
const props: Parameters<typeof DayReport>[0] = {
  api: new BusinessApi('', { get: async () => null, set: async () => {} }),
  salon: {
    orgId: 'o',
    orgName: 'Org',
    locationId: 'l',
    locationName: 'Salon',
    city: '',
    role: 'owner',
    currency: 'PLN',
  },
  date,
  t,
  locale: 'ru',
  refresh: 0,
  enabled: true,
  hidden: false,
  refreshProps: {},
  onBack: jest.fn(),
  onVisit: jest.fn(),
};
const staffSalon = { ...props.salon, role: 'staff' as const };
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
  read.mockReset();
  Object.assign(props.api, { authed: read });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const render = (refresh: number, salon = props.salon) =>
  act(async () => root.render(createElement(DayReport, { ...props, refresh, salon })));
const press = (key: string) => act(async () => mockActions.get(key)!());

it('clears the personal summary when the last visit is undone and ignores a late refresh', async () => {
  let finish!: (data: Report) => void;
  const own = { ...empty, scope: 'own' as const };
  const day = { ...own, staff: [{ ...person('a'), settled: true, settledAt: '18:45' }] };
  read
    .mockResolvedValueOnce(day)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(own);
  await render(0, staffSalon);
  expect(mockLayer.subtitle).toBe(
    '1\u00a0клиент · 1\u00a0услуга · ' + t.accounting.done + ' в 18:45',
  );
  expect(mockTexts).not.toContain(t.accounting.empty);
  await render(1, staffSalon);
  await render(2, staffSalon);
  expect(mockTexts).toContain(t.accounting.empty);
  await act(async () => finish(day));
  expect(mockLayer.subtitle).toBeUndefined();
  expect(mockTexts).toContain(t.accounting.empty);
  expect(mockActions.has('day-top')).toBe(false);
});

it('tracks the selected specialist by id across reordering and returns to the team after removal', async () => {
  const team = Array.from({ length: 12 }, (_, i) => person(String(i)));
  const selected = { ...person('10'), settled: true, settledAt: '17:20' };
  const remaining = team.filter((row) => row.id !== selected.id);
  read
    .mockResolvedValueOnce({ ...empty, staff: team })
    .mockResolvedValueOnce({ ...empty, staff: [selected, ...remaining] })
    .mockResolvedValueOnce({ ...empty, staff: remaining });
  await render(0);
  await press('day-top');
  expect(mockActions.size).toBe(team.length);
  const open = mockActions.get('day-staff-10')!;
  await act(async () => {
    open();
    open();
  });
  expect(mockLayer.testID).toBe('day-person');
  expect(mockLayer.subtitle).toContain(t.accounting.pending);
  await render(1);
  expect(mockLayer.subtitle).toContain(t.accounting.done + ' в 17:20');
  await render(2);
  expect(mockLayer.testID).toBe('day-team');
  expect(mockActions.has('day-staff-10')).toBe(false);
  await press('day-staff-11');
  expect(mockLayer.subtitle).toContain(t.accounting.pending);
  await act(async () => mockLayer.onBack());
  expect(mockLayer.testID).toBe('day-team');
  await act(async () => mockLayer.onBack());
  expect(mockActions.has('day-top')).toBe(true);
  expect(props.onBack).not.toHaveBeenCalled();
});

it('rejects a salon report for staff and retries without reopening the previous team', async () => {
  let finish!: (data: Report) => void;
  const location = { ...empty, staff: [person('a')] };
  read
    .mockResolvedValueOnce(location)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(location)
    .mockResolvedValueOnce({ ...empty, scope: 'own' });
  await render(0);
  await press('day-top');
  expect(mockActions.has('day-staff-a')).toBe(true);
  await render(1);
  await render(1, staffSalon);
  expect(mockTexts).toContain(t.error.generic);
  expect(mockActions.has('day-staff-a')).toBe(false);
  await press(t.retry + ' · ' + t.day.summary);
  expect(mockTexts).toContain(t.accounting.empty);
  await act(async () => finish(location));
  expect(mockTexts).not.toContain(t.error.generic);
  expect(mockTexts).toContain(t.accounting.empty);
  expect(mockActions.size).toBe(0);
});
