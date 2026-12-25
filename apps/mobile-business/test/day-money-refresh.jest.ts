import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { ApiError, BusinessApi, type DaySummary } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import * as dayNet from '../src/dayNet';
import * as rateStepsApi from '../src/rateStepsApi';
import { DaySummaryPanel } from '../src/screens/DaySummaryPanel';
import type { SalonChoice } from '../src/screens/SalonsScreen';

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
    Button: () => null,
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
jest.mock('../src/screens/DaySummaryMoney', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  return {
    DaySummaryMoney: ({ report, problem }: { report: DaySummary; problem: ReactNode }) => {
      react.useEffect(() => {
        mockShown.figures = report.totalGrosze;
        return () => {
          mockShown.figures = null;
        };
      });
      return problem;
    },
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
  staff: [],
  payments: [],
  totalGrosze,
  ownerShareGrosze: totalGrosze,
});

let root: { render(node: ReactNode): void; unmount(): void };
let reads: { resolve(report: DaySummary): void; reject(error: Error): void }[];
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
let netRead: jest.SpiedFunction<typeof dayNet.readDayNet>;
let props: Parameters<typeof DaySummaryPanel>[0];
const render = (change: Partial<typeof props> = {}) => {
  props = { ...props, ...change };
  return act(async () => root.render(createElement(DaySummaryPanel, props)));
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
  reads = [];
  jest
    .spyOn(rateStepsApi, 'readDayMoney')
    .mockImplementation(
      () => new Promise((resolve, reject) => void reads.push({ resolve, reject })),
    );
  // The owner's screen also reads the net of the day.
  netRead = jest.spyOn(dayNet, 'readDayNet').mockResolvedValue(null);
  props = { api, salon, date: '2026-12-08', locale: 'pl', currency: 'PLN', t, refresh: 1 };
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
