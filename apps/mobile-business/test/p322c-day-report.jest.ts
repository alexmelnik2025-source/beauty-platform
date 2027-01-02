import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import type { StyleProp, ViewStyle } from 'react-native';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { todayIn } from '../src/day';
import { olderReport, type DayReport as Report } from '../src/dayReport';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { DayReport } from '../src/screens/DayReport';
import { pluralForm } from '../src/plural';
import { dayReportWords } from '../src/screens/dayReportWords';

const mockFullRows = new Set<ReactNode>();
const mockTexts = new Set<{ children: ReactNode }>();
const mockActions = new Map<string, () => void>();
const mockLabels = new Map<string, string>();
function mockText(props: { children: ReactNode }) {
  const { useLayoutEffect } = jest.requireActual<typeof import('react')>('react');
  useLayoutEffect(() => {
    mockTexts.add(props);
    return () => {
      mockTexts.delete(props);
    };
  }, [props]);
  return null;
}
function mockContainer({ children }: { children: ReactNode }) {
  return children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Text: mockText,
  View: ({ children, style }: { children: ReactNode; style: StyleProp<ViewStyle> }) => {
    const { StyleSheet } = jest.requireActual<typeof import('react-native')>('react-native-web');
    if (StyleSheet.flatten(style)?.flexBasis === '100%') mockFullRows.add(children);
    return children;
  },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
jest.mock('../src/ui', () => ({
  BusinessNetworkContext: jest.requireActual<typeof import('react')>('react').createContext(null),
  colors: {},
  Card: mockContainer,
  ErrorText: mockText,
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => {
    mockActions.set(label, onPress);
    return null;
  },
  Pressable: ({
    children,
    testID,
    onPress,
    accessibilityLabel,
  }: {
    children: ReactNode;
    testID: string;
    onPress: () => void;
    accessibilityLabel: string;
  }) => {
    mockActions.set(testID, onPress);
    mockLabels.set(testID, accessibilityLabel);
    return children;
  },
}));
jest.mock('../src/screens/DaySummaryScreen', () => ({ DaySummaryScreen: mockContainer }));
jest.mock('react-native-safe-area-context', () => ({}));

const t = DICTIONARIES.ru;
const date = todayIn('Europe/Warsaw', new Date('2026-12-31T23:01:00Z'));
const empty = {
  ...olderReport(
    { date, scope: 'location', staff: [], payments: [], totalGrosze: 0, ownerShareGrosze: 0 },
    null,
    'PLN',
  ),
  clients: 0,
};
const read = jest.fn<(method: string, path: string) => Promise<unknown>>();
const props: Parameters<typeof DayReport>[0] = {
  api: new BusinessApi('', { get: async () => null, set: async () => {} }),
  salon: {
    orgId: 'o',
    orgName: 'Org',
    locationId: 'l',
    locationName: 'Salon',
    city: '',
    currency: 'PLN',
    role: 'owner',
  },
  date,
  t,
  locale: 'ru',
  refresh: 1,
  enabled: true,
  hidden: false,
  refreshProps: {},
  onBack: () => {},
  onVisit: () => {},
};
let root: { render(node: ReactNode): void; unmount(): void };
const render = (change: Partial<typeof props> = {}) =>
  act(async () => root.render(createElement(DayReport, { ...props, ...change })));
const press = (key: string) => act(async () => mockActions.get(key)!());
const visible = () => Array.from(mockTexts, (p) => p.children).join(' ');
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
  mockFullRows.clear();
  mockActions.clear();
  mockLabels.clear();
});

it.each(LOCALES)('shows zero totals and an empty team at 320px and 200%% in %s', async (locale) => {
  read.mockResolvedValue(empty);
  await render({ locale, t: DICTIONARIES[locale] });
  expect(mockLabels.get('day-top')).toContain(
    '0\u00a0' + dayReportWords[locale].serviceForms[locale === 'fr' ? 0 : locale === 'ro' ? 1 : 2],
  );
  await press('day-top');
  expect(visible()).toContain(DICTIONARIES[locale].accounting.empty);
  expect(visible()).not.toMatch(/NaN|undefined/);
});
it('keeps the salon day across New Year when yesterday finishes last', async () => {
  let finish!: (data: Report) => void;
  read
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValue(empty);
  await render({ date: '2026-12-31' });
  await render();
  expect(read).toHaveBeenLastCalledWith(
    'GET',
    '/v1/organizations/o/locations/l/reports/day-report?date=2027-01-01',
  );
  await act(async () => finish({ ...empty, date: '2026-12-31', revenueGrosze: 98700 }));
  expect(visible()).not.toContain('987');
  expect(mockLabels.get('day-top')).toContain('0');
});
it.each([null, {}, { ...empty, staff: [null] }, { ...empty, payments: [null] }])(
  'offers retry for a broken response %#',
  async (data) => {
    read.mockResolvedValueOnce(data).mockResolvedValue(empty);
    await render();
    expect(visible()).toContain(t.error.generic);
    expect(mockActions.has('day-top')).toBe(false);
    await press(t.retry);
    expect(mockActions.has('day-top')).toBe(true);
    expect(visible()).not.toContain(t.error.generic);
  },
);
const row = {
  id: 'r',
  time: '00:01',
  paid: true,
  amountGrosze: 12300,
  customer: 'Anna',
  source: 'visit',
  visitId: 'v',
};
const part = {
  payments: [],
  revenueGrosze: 12300,
  netGrosze: null,
  vatGrosze: null,
  purchaseCostGrosze: null,
  productsWithoutCost: null,
};
it('keeps the specialist visit and its local time without item and method lists', async () => {
  const person = {
    ...part,
    id: 'a',
    name: 'Jo',
    clients: 1,
    services: 1,
    commissionGrosze: 0,
    serviceCommissionGrosze: 0,
    productCommissionGrosze: 0,
    monthTopUpGrosze: 0,
    tipsGrosze: 0,
    payoutGrosze: 0,
    settled: null,
    servicePercent: null,
    productPercent: null,
    rows: [row],
  };
  read.mockResolvedValue({ ...empty, scope: 'own', staff: [person] });
  await render();
  expect(visible()).toContain('00:01');
  expect(visible()).toContain('Anna');
  expect(mockFullRows.size).toBeGreaterThan(0);
  expect(visible()).toContain('123');
  expect(visible()).not.toContain(dayReportWords.ru.unpaid);
});
it('keeps the readable sale items without inventing a missing amount or paid status', async () => {
  read.mockResolvedValue({
    ...empty,
    sale: {
      ...part,
      quantity: 2,
      rows: [
        { ...row, items: [null, {}, { name: 'Shampoo', quantity: 2 }], methods: [] },
        { id: 'b', items: [], customer: 'Eva' },
      ],
    },
  });
  await render();
  await press('day-top');
  await press('day-sale-card');
  expect(visible()).toContain('Shampoo ×\u00a02');
  expect(visible()).toContain('Eva');
  expect(visible()).not.toMatch(/undefined|NaN|Не оплачено/);
});

it('keeps known totals when the breakdown is missing, without printing NaN', async () => {
  read.mockResolvedValue({
    ...empty,
    servicesGrosze: undefined,
    productsGrosze: undefined,
    revenueGrosze: 12300,
  });
  await render();
  expect(visible()).toContain('123');
  expect(visible()).not.toContain('NaN');
});

it.each(LOCALES)('reads both counts on the team button in %s', async (locale) => {
  const words = dayReportWords[locale];
  for (const n of [0, 1, 2, 5, 11, 12, 13, 14, 22]) {
    read.mockResolvedValueOnce({ ...empty, clients: n, services: n });
    await render({ locale, t: DICTIONARIES[locale], refresh: n });
    const plural = pluralForm(locale, n);
    const form = plural === 'one' ? 0 : plural === 'few' ? 1 : 2;
    expect(mockLabels.get('day-top')).toContain(
      `${n}\u00a0${words.clientForms[form]} · ${n}\u00a0${words.serviceForms[form]}`,
    );
  }
});

it('keeps the previous figures during a broken refresh and retries once on a double tap', async () => {
  read
    .mockResolvedValueOnce({ ...empty, revenueGrosze: 45600 })
    .mockResolvedValueOnce({ ...empty, sale: { rows: [null] } })
    .mockResolvedValueOnce(empty);
  await render();
  await render({ refresh: 2 });
  expect(visible()).toContain('456');
  expect(visible()).toContain(t.error.generic);
  const retry = mockActions.get(t.retry)!;
  await act(async () => {
    retry();
    retry();
  });
  expect(read).toHaveBeenCalledTimes(3);
  expect(visible()).not.toContain('456');
  expect(visible()).not.toContain(t.error.generic);
});
