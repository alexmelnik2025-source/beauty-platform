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

function mount(response: unknown, data: MyAnalysis | null = null) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'myAnalysis').mockResolvedValue(response as MyAnalysis);
  const setData = vi.fn();
  const setError = vi.fn();
  vi.mocked(useState)
    .mockReturnValueOnce([0, vi.fn()])
    .mockReturnValueOnce([data, setData])
    .mockReturnValueOnce([null, setError]);
  vi.mocked(useEffect).mockImplementationOnce((effect) => {
    effect();
  });
  const screen = AnalysisScreen({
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
  return { api, screen, setData, setError };
}

async function load(response: unknown) {
  const { setData, setError } = mount(response);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { setData, setError };
}

it.each([
  null,
  { ...report, current: null },
  { ...report, current: { ...report.current, tipsGrosze: undefined } },
  { ...report, previous: { ...previous, from: '2026-13-01' } },
  { ...report, previousToDate: { ...previous, to: '2026-11-31' } },
  { ...report, currency: '??' },
  { ...report, goal: null },
  { ...report, goal: { amountGrosze: null } },
  { ...report, returning: undefined },
  { ...report, returning: [null] },
  { ...report, returning: [{ ...row, months: 12 }] },
  { ...report, returning: [{ ...row, percent: 101 }] },
  { ...report, returning: [row, row] },
])('routes a broken analysis to the retry state %#', async (response) => {
  const { setData, setError } = await load(response);
  expect(setError).toHaveBeenLastCalledWith(expect.any(Error));
  expect(setData).toHaveBeenCalledTimes(1);
  expect(setData).toHaveBeenCalledWith(null);
});

it.each([report, { ...report, returning: [] }])(
  'keeps valid empty results %#',
  async (response) => {
    const { setData, setError } = await load(response);
    expect(setData).toHaveBeenLastCalledWith(response);
    expect(setError).toHaveBeenLastCalledWith(null);
  },
);

it('rejects missing goal data after a save or a conflict reload', async () => {
  const { api, screen } = mount({ ...report, goal: null }, report);
  vi.spyOn(api, 'setMonthlyGoal').mockResolvedValue(null!);
  const section = screen.props.children[2].props.children;
  await expect(section.props.save(report.goal)).rejects.toThrow();
  await expect(section.props.reload()).rejects.toThrow();
});
