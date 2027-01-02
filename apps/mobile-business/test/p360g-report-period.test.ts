import { expect, it, vi } from 'vitest';
import { analysisView } from '../src/analysis';
import type { MyAnalysis } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { isReportRange, monthWeeks } from '../src/reportCalendar';

vi.mock('react-native', () => vi.importActual('react-native-web'));

it('compares an empty January with December to date but charts the full December', () => {
  const earnings = (from: string, to: string, servicesGrosze: number) => ({
    from,
    to,
    servicesGrosze,
    tipsGrosze: 0,
    productsGrosze: 0,
    totalGrosze: servicesGrosze,
  });
  const report: MyAnalysis = {
    today: '2027-01-03',
    currency: 'PLN',
    staffName: 'Anna',
    own: true,
    goal: { amountGrosze: null, version: 0 },
    current: earnings('2027-01-01', '2027-01-03', 0),
    previousToDate: earnings('2026-12-01', '2026-12-03', 12500),
    previous: earnings('2026-12-01', '2026-12-31', 90000),
    returning: [],
  };
  const view = analysisView(report, DICTIONARIES.en.analysis, 'en', 'own');
  expect(view.comparison?.replace(/[\u00a0\u202f]/g, ' ')).toBe('125 zł less than by 3 December');
  expect(view.bars).toEqual([
    { label: 'January, up to today', amount: expect.stringMatching(/^0\szł$/u), share: 0 },
    { label: 'December, whole month', amount: expect.stringMatching(/^900\szł$/u), share: 1 },
  ]);
});

// At local midnight in Warsaw the UTC offsets differ between the two endpoints.
it.each([
  ['2025-03-30', '2026-03-30', '2026-03-31'],
  ['2025-10-26', '2026-10-26', '2026-10-27'],
])(
  'counts calendar days at the 366-day limit starting on the clock change %s',
  (from, last, extra) => {
    expect(isReportRange({ from, to: last })).toBe(true);
    expect(isReportRange({ from, to: extra })).toBe(false);
  },
);

it.each([
  ['2026-03-01', '2026-03-23', '2026-03-30'],
  ['2026-10-01', '2026-10-19', '2026-10-26'],
])('keeps the Mondays on both sides of the Warsaw clock change in %s', (month, before, after) => {
  expect(monthWeeks(month).slice(-2)).toEqual([before, after]);
});
