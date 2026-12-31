import { analysisView, goalView } from '../src/analysis';
import { useEffect, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi, type MyAnalysis } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { AnalysisScreen } from '../src/screens/AnalysisScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/tabPage', () => ({ useTabPage: () => true }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useEffect: vi.fn(), useState: vi.fn() };
});

const previous = {
  from: '2026-11-01',
  to: '2026-11-30',
  servicesGrosze: null,
  tipsGrosze: 0,
  productsGrosze: null,
  totalGrosze: 0,
};
const row = { months: 3, clients: 0, returned: 0, percent: null };
const report: MyAnalysis = {
  today: '2026-12-10',
  currency: 'PLN',
  staffName: 'Anna',
  own: true,
  goal: { amountGrosze: null, version: 0 },
  current: { ...previous, from: '2026-12-01', to: '2026-12-10' },
  previous,
  previousToDate: { ...previous, to: '2026-11-10' },
  returning: [row],
};

async function load(response: unknown) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'myAnalysis').mockResolvedValue(response as MyAnalysis);
  const setData = vi.fn();
  const setError = vi.fn();
  vi.mocked(useState)
    .mockReturnValueOnce([0, vi.fn()])
    .mockReturnValueOnce([null, setData])
    .mockReturnValueOnce([null, setError]);
  vi.mocked(useEffect).mockImplementationOnce((effect) => {
    effect();
  });
  AnalysisScreen({
    api,
    locale: 'ru',
    t: DICTIONARIES.ru,
    back: 'Назад',
    onBack: vi.fn(),
    salon: {
      orgId: 'org',
      orgName: 'Org',
      locationId: 'loc',
      locationName: 'Salon',
      role: 'owner',
      city: 'Warsaw',
      currency: 'PLN',
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { setData, setError };
}

const zero = { ...row, clients: 10, percent: 0 };
it.each([
  { ...row, percent: 0 },
  { ...zero, clients: '10' },
  { ...zero, returned: '0' },
  { ...zero, returned: undefined },
  { ...zero, returned: -1 },
  { ...zero, returned: 11 },
  { ...zero, percent: '0' },
])('rejects invalid returning counts or percentages %#', async (entry) => {
  const { setError } = await load({ ...report, returning: [entry] });
  expect(setError).toHaveBeenLastCalledWith(expect.any(Error));
});

it.each([{ returning: [] }, { returning: [row] }, { returning: [zero] }])(
  'preserves empty periods and genuine zero percent %#',
  async ({ returning }) => {
    const data = { ...report, returning };
    const { setData } = await load(data);
    expect(setData).toHaveBeenLastCalledWith(data);
  },
);

it.each([{ totalGrosze: '0' }, { to: '2026-11-30' }])(
  'rejects invalid earnings periods %#',
  async (patch) => {
    const { setError } = await load({ ...report, current: { ...report.current, ...patch } });
    expect(setError).toHaveBeenLastCalledWith(expect.any(Error));
  },
);

const words = DICTIONARIES.ru.analysis;
const goal = { amountGrosze: 100, version: 1 };

it('keeps negative earnings visible without negative widths', () => {
  const current = { ...report.current, productsGrosze: -100, totalGrosze: -100 };
  const data = { ...report, current, goal };
  const view = analysisView(data, words, 'ru', 'own');
  expect(view.total).toContain('-1');
  expect(view.bars.map((bar) => bar.share)).toEqual([0, 0]);
  expect(goalView(data, words, 'ru')?.share).toBe(0);
});

it.each(['0', undefined, NaN])(
  'does not coerce invalid earnings into goal progress %#',
  (value) => {
    const current = { ...report.current, totalGrosze: value as number };
    expect(goalView({ ...report, current, goal }, words, 'ru')).toBeNull();
  },
);
