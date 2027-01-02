import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import { BusinessApi, type Location, type SalonReport, type StaffList } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import type { PublicHours } from '../src/openNow';
import { ClientsNowCard } from '../src/screens/ClientsNowCard';
import { ReportTeam } from '../src/screens/ReportTeam';
import { reportLabels } from '../src/screens/reportLabels';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type ElementProps = {
  children?: ReactNode;
  role?: string;
  style?: ViewStyle;
  testID?: string;
  accessibilityLabel?: string;
  a11yLabel?: string;
  'aria-expanded'?: boolean;
  onPress?: () => void;
  numberOfLines?: number;
  allowFontScaling?: boolean;
};

const mockMounted = new Set<ElementProps>();
function mockElement(props: ElementProps) {
  const React = jest.requireActual<typeof import('react')>('react');
  React.useEffect(() => {
    mockMounted.add(props);
    return () => {
      mockMounted.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
  View: mockElement,
  Text: mockElement,
}));
jest.mock('../src/ui', () => ({
  ...jest.requireActual<object>('../src/ui'),
  Button: mockElement,
  Card: mockElement,
  Pressable: mockElement,
  ErrorText: mockElement,
}));

const t = DICTIONARIES.pl;
const date = '2026-12-23';
let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
  jest.useFakeTimers({ now: Date.parse(date + 'T08:59:00Z') });
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const texts = () =>
  [...mockMounted]
    .flatMap((p) => (Array.isArray(p.children) ? p.children : [p.children]))
    .filter((v) => typeof v === 'string');
const button = (label: string) =>
  [...mockMounted].find((p) => (p.a11yLabel ?? p.accessibilityLabel) === label && p.onPress);
function expectScalable(text: string) {
  const node = [...mockMounted].find((p) => p.children === text);
  expect(node).toBeDefined();
  expect(node?.numberOfLines).toBeUndefined();
  expect(node?.allowFontScaling).not.toBe(false);
}

const displayName = 'Aleksandra Katarzyna Kowalska-Wiśniewska';
const person = { id: 'one', displayName, active: true };
const staff = [
  {
    ...person,
    completed: 1,
    noShow: 0,
    cancelledByClient: 1,
    cancelledBySalon: 2,
    revenueGrosze: 500,
  },
];
const payout = {
  staffId: person.id,
  name: displayName,
  servicesCount: 1,
  revenueGrosze: 500,
  commissionPercent: 0,
  commissionGrosze: 0,
  productCommissionPercent: 0,
  tipsGrosze: 75,
  payoutGrosze: 75,
};
const onAnalysis = jest.fn();
function report(overrides: object, team: object[] = []) {
  return act(async () =>
    root.render(
      h(ReportTeam, {
        report: {
          scope: 'location',
          staff: [],
          payouts: [],
          ...overrides,
        } as unknown as SalonReport,
        team: team as StaffList,
        r: t.reports,
        locale: 'pl',
        money: (n) => n + ' gr',
        analysisLabel: 'Analysis',
        onAnalysis,
      }),
    ),
  );
}

it('replaces the empty status with active specialists without visits only in salon scope', async () => {
  const team = [person, { ...person, id: 'two', displayName: 'Inactive', active: false }];
  await report({});
  expect([...mockMounted].find((p) => p.role === 'status')?.children).toBe(reportLabels.pl.empty);
  expect(texts()).not.toContain(reportLabels.pl.tap);
  await report({}, team);
  expect(texts()).toContain(displayName);
  expect(texts()).not.toContain('Inactive');
  expect(texts()).not.toContain(reportLabels.pl.empty);
  await report({ scope: 'own' }, team);
  expect(texts()).toContain(reportLabels.pl.empty);
  expect(texts()).not.toContain(displayName);
  expect(button('Analysis: ' + displayName)).toBeUndefined();
});

it('keeps one wrapping row and the full analysis target for a long name at 320 px', async () => {
  await report({ staff, payouts: [payout] }, [person]);
  expect(texts().filter((text) => text === displayName)).toHaveLength(1);
  expectScalable(displayName);
  const name = [...mockMounted].find((p) => p.children === displayName);
  expect(StyleSheet.flatten(name?.style)?.maxWidth).toBe('100%');
  const row = [...mockMounted].find(
    (p) => Array.isArray(p.children) && p.children.some((child) => child?.props === name),
  );
  expect(StyleSheet.flatten(row?.style)?.flexWrap).toBe('wrap');
  const label = displayName + ' · 500 gr · 1 wizyta';
  const cancellations = fill(t.reports.rowCancelled, {
    n: '3',
    split: fill(t.reports.cancelledSplit, { client: '1', salon: '2' }),
  });
  expect(button(label)?.['aria-expanded']).toBe(false);
  expect(texts()).not.toContain(cancellations);
  await act(async () => button(label)!.onPress!());
  expect(button(label)?.['aria-expanded']).toBe(true);
  expect(texts()).toContain(cancellations);
  expect(texts().some((text) => text.includes('75 gr'))).toBe(true);
  await act(async () => button(label)!.onPress!());
  expect(texts()).not.toContain(cancellations);
  await act(async () => button('Analysis: ' + displayName)!.onPress!());
  expect(onAnalysis).toHaveBeenCalledWith({ id: person.id, name: displayName });
});

it('shows the product commission amount without a percent for a mixed period', async () => {
  await report({
    staff,
    payouts: [
      {
        ...payout,
        productCommissionPercent: null,
        productsGrosze: 20000,
        productCommissionGrosze: 3000,
        payoutGrosze: 3075,
      },
    ],
  });
  await act(async () => button(displayName + ' · 500 gr · 1 wizyta')!.onPress!());
  expect(texts()).toContain(
    fill(t.reports.payoutRowProducts, {
      products: '20000 gr',
      commission: '3000 gr',
    }),
  );
});

it('removes expanded details and the payout action when a refresh omits the amount', async () => {
  await report({ staff, payouts: [payout] });
  const label = displayName + ' · 500 gr · 1 wizyta';
  await act(async () => button(label)!.onPress!());
  expect(texts().join(' ')).toContain('75 gr');
  await report({ staff, payouts: [{ ...payout, payoutGrosze: undefined }] });
  expect(button(label)).toBeUndefined();
  expect(texts()).not.toContain(reportLabels.pl.tap);
  expect(texts().join(' ')).not.toContain('75 gr');
  expect(texts()).toContain(fill(t.reports.row, { completed: '1', noShow: '0' }));
});

function card(locationId: string) {
  const salon: SalonChoice = {
    orgId: 'org',
    orgName: 'Studio',
    locationId,
    locationName: 'Salon',
    city: '',
    role: 'owner',
    currency: 'PLN',
  };
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  jest
    .spyOn(api, 'location')
    .mockResolvedValue({ onlineBookingEnabled: true, slug: locationId } as Location);
  const hours: PublicHours = {
    timezone: 'Europe/Warsaw',
    openingHours: [],
    todayHours: { date, intervals: [{ start: '10:00', end: '10:01' }] },
  };
  const read = jest.spyOn(api, 'publicHours').mockResolvedValue(hours);
  const render = (reloads: number) =>
    act(async () => root.render(h(ClientsNowCard, { api, t, salon, locale: 'pl', reloads })));
  return { read, render, hours };
}

it('updates the scalable summary at opening and closing without rereading on the first calendar response', async () => {
  const { read, render } = card('clock');
  await render(0);
  expectScalable(fill(t.clientsNow.opensToday, { time: '10:00' }));
  await render(1);
  await act(async () => {
    jest.advanceTimersByTime(60000);
  });
  expectScalable(fill(t.clientsNow.openUntil, { time: '10:01' }));
  await act(async () => {
    jest.advanceTimersByTime(60000);
  });
  expect(texts()).toContain(t.clientsNow.closedNow);
  expect(read).toHaveBeenCalledTimes(1);
});

it('drops stale expanded hours after an incomplete calendar refresh and reads a corrected schedule on retry', async () => {
  const { read, render, hours } = card('refresh');
  await render(1);
  const more = t.navigation.more + ': ' + t.clientsNow.label;
  await act(async () => button(more)!.onPress!());
  expect(texts()).toContain(t.clientsNow.hint);
  read.mockResolvedValueOnce({ ...hours, openingHours: undefined } as unknown as PublicHours);
  await render(2);
  expect(texts()).toContain(t.error.network);
  expect(texts()).not.toContain(t.clientsNow.closedNow);
  expect(texts()).not.toContain(t.clientsNow.hint);
  expect(texts().join(' ')).not.toContain('10:00');
  expect(button(more)).toBeUndefined();
  read.mockResolvedValueOnce({
    ...hours,
    todayHours: { date, intervals: [{ start: '12:00', end: '15:00' }] },
  });
  await act(async () => button(t.day.refresh + ': ' + t.clientsNow.label)!.onPress!());
  expect(read).toHaveBeenCalledTimes(3);
  expect(texts()).not.toContain(t.error.network);
  expect(texts()).toContain(fill(t.clientsNow.opensToday, { time: '12:00' }));
});
