import { expect, it, vi } from 'vitest';
import { analysisView, goalView } from '../src/analysis';
import type { MyAnalysis } from '../src/api';
import { DICTIONARIES } from '../src/i18n';

vi.mock('react-native', () => vi.importActual('react-native-web'));

const words = DICTIONARIES.ru.analysis;
const previous = {
  from: '2026-11-01',
  to: '2026-11-30',
  servicesGrosze: 0,
  tipsGrosze: 0,
  productsGrosze: 0,
  totalGrosze: 0,
};
const data: MyAnalysis = {
  today: '2026-12-10',
  currency: 'PLN',
  staffName: 'Anna',
  own: true,
  goal: { amountGrosze: 0, version: 1 },
  current: { ...previous, from: '2026-12-01', to: '2026-12-10' },
  previous,
  previousToDate: { ...previous, to: '2026-11-10' },
  returning: [],
};

it.each([0, 500])('hides a zero goal with %i earned', (tipsGrosze) => {
  const current = { ...data.current, tipsGrosze, totalGrosze: tipsGrosze };
  expect(goalView({ ...data, current }, words, 'ru')).toBeNull();
});

it('does not claim two empty months when the previous rate was unset', () => {
  const view = analysisView(
    {
      ...data,
      previous: { ...previous, servicesGrosze: null },
      previousToDate: { ...data.previousToDate, servicesGrosze: null },
    },
    words,
    'ru',
    'own',
  );
  expect(view.comparison).toBeNull();
  expect(view.bars.map((bar) => bar.share)).toEqual([0, 0]);
  expect(view.bars[1]?.amount).toBe(words.notSet);
});

it('skips comparison when the previous cutoff date is empty', () => {
  const view = analysisView(
    {
      ...data,
      current: { ...data.current, tipsGrosze: 500, totalGrosze: 500 },
      previousToDate: { ...data.previousToDate, to: '' },
    },
    words,
    'ru',
    'own',
  );
  expect(view.comparison).toBeNull();
  expect(view.bars.map((bar) => bar.share)).toEqual([1, 0]);
});
