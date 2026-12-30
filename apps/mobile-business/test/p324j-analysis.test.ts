import { expect, it, vi } from 'vitest';
import { analysisView, returningText } from '../src/analysis';
import type { MyAnalysis } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';

vi.mock('react-native', () => vi.importActual('react-native-web'));

const previous = {
  from: '2026-12-01',
  to: '2026-12-31',
  servicesGrosze: 0,
  tipsGrosze: 0,
  productsGrosze: null,
  totalGrosze: 0,
};
const report: MyAnalysis = {
  today: '2027-01-01',
  currency: 'PLN',
  staffName: 'Anna',
  own: true,
  goal: { amountGrosze: null, version: 0 },
  current: { ...previous, from: '2027-01-01', to: '2027-01-01' },
  previous,
  previousToDate: { ...previous, to: '2026-12-01' },
  returning: [],
};

it.each(LOCALES)('shows zero earnings across an empty year boundary in %s', (locale) => {
  const words = DICTIONARIES[locale].analysis;
  const view = analysisView(report, words, locale, 'own');
  expect(view.comparison).toBe(words.empty);
  expect(view.total).toContain('0');
  expect(view.bars.map(({ share, amount }) => [share, amount])).toEqual([
    [0, view.total],
    [0, view.total],
  ]);
  expect(view.parts.map((part) => part.amount)).toEqual([view.total, view.total, words.noShare]);
});

it.each(LOCALES)(
  'keeps the month count with its unit even when the percentage ends in it in %s',
  (locale) => {
    for (const months of [3, 6]) {
      const text = returningText(
        10 + months,
        months,
        DICTIONARIES[locale].analysis,
        locale,
        'person',
      );
      expect(text).toContain(` ${months}\u00a0`);
    }
  },
);
