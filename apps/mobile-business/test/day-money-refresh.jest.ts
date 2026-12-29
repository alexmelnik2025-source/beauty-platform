import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { ApiError, BusinessApi, type DaySummary } from '../src/api';
import { BusinessNetwork } from '../src/network';
import { BusinessNetworkContext } from '../src/ui';
import { DICTIONARIES } from '../src/i18n';
import * as dayNet from '../src/dayNet';
import type { DayReport as Report } from '../src/dayReport';
import * as rateStepsApi from '../src/rateStepsApi';
import { DayReport } from '../src/screens/DayReport';
import type { SalonChoice } from '../src/screens/SalonsScreen';

let mockRetry: { onPress: () => void; disabled?: boolean; busy?: boolean };
const mockShown: { figures: number | null; error: ReactNode } = { figures: null, error: null };
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
}));
jest.mock('../src/ui', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  return {
    colors: {},
    BusinessNetworkContext: react.createContext(null),
    Button: (props: typeof mockRetry) => {
      mockRetry = props;
      return null;
    },
    Pressable: () => null,
    ErrorText: ({ children }: { children: ReactNode }) => {
      react.useEffect(() => {
        mockShown.error = children;
        return () => {
          mockShown.error = null;
        };
      });
      return null;
    },
  };
});
jest.mock('../src/screens/DaySummaryScreen', () => ({
  DaySummaryScreen: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../src/screens/DayReportScreens', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  const Shown = ({ report }: { report: Report }) => {
    react.useEffect(() => {
      mockShown.figures = report.revenueGrosze;
      return () => {
        mockShown.figures = null;
      };
    });
    return null;
  };
  return {
    SalonDay: Shown,
    PersonDay: ({ person }: { person: Report['staff'][number] }) =>
      react.createElement(Shown, { report: person as unknown as Report }),
  };
});

const t = DICTIONARIES.pl;
const salon: SalonChoice = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'owner',
  currency: 'PLN',
};
const day = (totalGrosze: number, scope: DaySummary['scope'] = 'location'): DaySummary => ({
  date: '2026-12-08',
  scope,
  staff: [
    {
      id: 'anna',
      name: 'Anna',
      services: [{ id: 'cut', name: 'Cut', quantity: 1, amountGrosze: totalGrosze }],
      productsQuantity: 0,
      productsGrosze: 0,
      tipsGrosze: 0,
      totalGrosze,
      commissionPercent: null,
      commissionGrosze: 0,
      productCommissionPercent: 0,
      productCommissionGrosze: 0,
      payoutGrosze: 0,
    },
  ],
  payments: [],
  totalGrosze,
  ownerShareGrosze: totalGrosze,
});

let network: BusinessNetwork;
let root: { render(node: ReactNode): void; unmount(): void };
let reads: { resolve(report: DaySummary): void; reject(error: Error): void }[];
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
let netRead: jest.SpiedFunction<typeof dayNet.readDayNet>;
let props: Parameters<typeof DayReport>[0];
const render = (change: Partial<typeof props> = {}) => {
  props = { ...props, ...change };
  return act(async () =>
    root.render(
      createElement(
        BusinessNetworkContext.Provider,
        { value: network },
        createElement(DayReport, props),
      ),
    ),
  );
};
const answer = (read: number, report: DaySummary) => act(async () => reads[read]!.resolve(report));

beforeEach(async () => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
  network = new BusinessNetwork();
  reads = [];
  jest
    .spyOn(rateStepsApi, 'readDayMoney')
    .mockImplementation(
      () => new Promise((resolve, reject) => void reads.push({ resolve, reject })),
    );
  // The owner's screen also reads the net of the day.
  netRead = jest.spyOn(dayNet, 'readDayNet').mockResolvedValue(null);
  // A server from before the day report: its two older reports answer instead.
  jest
    .spyOn(api as unknown as { authed: () => Promise<unknown> }, 'authed')
    .mockRejectedValue(new ApiError(404, 'none'));
  props = {
    api,
    salon,
    date: '2026-12-08',
    locale: 'pl',
    t,
    refresh: 1,
    enabled: true,
    hidden: false,
    refreshProps: {},
    onBack: () => {},
    onVisit: () => {},
  };
  await render();
  await answer(0, day(100));
  expect(mockShown.figures).toBe(100);
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.deleteProperty(globalThis, 'window');
  jest.restoreAllMocks();
});

it('keeps the figures during a refresh and after it fails, then clears the error', async () => {
  await render({ refresh: 2 });
  expect(mockShown).toEqual({ figures: 100, error: null });
  await act(async () => reads[1]!.reject(new ApiError(500, 'failed')));
  expect(mockShown).toEqual({ figures: 100, error: t.error.generic });
  await render({ refresh: 3 });
  expect(mockShown).toEqual({ figures: 100, error: t.error.generic });
  await answer(2, day(200));
  expect(mockShown).toEqual({ figures: 200, error: null });
});

it.each<[string, Partial<typeof props>, DaySummary]>([
  ['day', { date: '2026-12-07' }, day(300)],
  ['salon', { salon: { ...salon, locationId: 'other' } }, day(300)],
  ['role', { salon: { ...salon, role: 'staff' } }, day(300, 'own')],
])('clears the figures for another %s and ignores the late answer', async (_, change, next) => {
  await render({ refresh: 2 });
  await render(change);
  expect(mockShown.figures).toBeNull();
  await answer(1, day(999));
  expect(mockShown.figures).toBeNull();
  await answer(2, next);
  expect(mockShown).toEqual({ figures: 300, error: null });
});

it.each(['manager', 'staff'] as const)('never asks for the net of the day as %s', async (role) => {
  netRead.mockClear();
  await render({ salon: { ...salon, role } });
  await answer(1, day(300, role === 'staff' ? 'own' : 'location'));
  expect(mockShown.figures).toBe(300);
  expect(netRead).not.toHaveBeenCalled();
});

it('keeps the last figures together when only the net of the day fails', async () => {
  netRead.mockRejectedValueOnce(new ApiError(500, 'failed'));
  await render({ refresh: 2 });
  await answer(1, day(200));
  expect(mockShown).toEqual({ figures: 100, error: t.error.generic });
});

it('reads one report from a newer server and nothing older', async () => {
  const seen = reads.length;
  netRead.mockClear();
  jest
    .spyOn(api as unknown as { authed: () => Promise<unknown> }, 'authed')
    .mockResolvedValue({ ...day(0), revenueGrosze: 700 });
  await render({ refresh: 2 });
  expect(mockShown).toEqual({ figures: 700, error: null });
  expect(reads).toHaveLength(seen);
  expect(netRead).not.toHaveBeenCalled();
});

it('prevents a second retry while the first one refreshes saved figures', async () => {
  await render({ refresh: 2 });
  await act(async () => reads[1]!.reject(new Error('offline')));
  const press = () =>
    act(async () => {
      if (!mockRetry.disabled && !mockRetry.busy) mockRetry.onPress();
    });
  await press();
  await press();
  expect(reads).toHaveLength(3);
  await answer(2, day(200));
  expect(mockShown).toEqual({ figures: 200, error: null });
});

it('translates a failed refresh immediately when the language changes', async () => {
  await render({ refresh: 2 });
  await act(async () => reads[1]!.reject(new ApiError(429, 'limit')));
  expect(mockShown.error).toBe(t.error.tooMany);
  await render({ locale: 'ru', t: DICTIONARIES.ru });
  expect(mockShown.error).toBe(DICTIONARIES.ru.error.tooMany);
});

it('resumes the waiting read through the offline banner without restarting the report', async () => {
  const request = jest
    .fn<() => Promise<DaySummary>>()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(day(300));
  jest
    .spyOn(rateStepsApi, 'readDayMoney')
    .mockImplementationOnce(() => network.send(request, true));
  await render({ refresh: 2 });
  expect(mockShown.error).toBe(t.error.network);
  expect(mockRetry.disabled).toBeFalsy();
  await act(async () => mockRetry.onPress());
  expect(request).toHaveBeenCalledTimes(2);
  expect(rateStepsApi.readDayMoney).toHaveBeenCalledTimes(2);
  expect(mockShown).toEqual({ figures: 300, error: null });
});
