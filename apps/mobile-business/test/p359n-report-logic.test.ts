import { expect, it } from 'vitest';
import {
  change,
  dayBars,
  peakHours,
  reportAmounts,
  reportMoney,
  weekdayLong,
} from '../src/reports';
import { reportCount, reportDate } from '../src/screens/reportLabels';

it('keeps zero owner earnings distinct from hidden earnings in an empty period', () => {
  const empty = {
    totals: { revenueGrosze: 0 },
    products: { totalGrosze: 0 },
    payouts: [],
    amounts: { turnoverGrosze: 0, commissionsGrosze: 0, tipsDueGrosze: 0, payoutGrosze: 0 },
    ownerEarningsGrosze: 0,
  };
  expect(reportAmounts({ ...empty, scope: 'location' })).toEqual({
    turnover: 0,
    owner: 0,
    payout: 0,
  });
  expect(reportAmounts({ ...empty, scope: 'own' })).toEqual({
    turnover: 0,
    owner: null,
    payout: 0,
  });
  expect(peakHours([])).toEqual([]);
  expect(change(0, 0)).toBeNull();
  expect(change(0, 1)).toBe('−100%');
});

it('does not coerce an unknown metric into a valid count key', () => {
  for (const metric of ['paidVisits', 'paid ', ['paid']]) {
    // @ts-expect-error Exercise unsupported metric values at runtime.
    expect(reportCount('en', metric, 1)).toBe('—');
  }
});

it('distinguishes days one grosz apart at the safe integer limit', () => {
  const bars = dayBars([
    { date: '2028-01-01', completed: 1, revenueGrosze: Number.MAX_SAFE_INTEGER - 1 },
    { date: '2028-01-02', completed: 1, revenueGrosze: Number.MAX_SAFE_INTEGER },
  ]);
  expect(bars.map((bar) => bar.best)).toEqual([false, true]);
  expect(bars[0]!.share).toBeLessThan(1);
  expect(bars[1]!.share).toBe(1);
  const money = reportMoney('EUR', 'en');
  expect(bars.map((bar) => money(bar.revenueGrosze))).toEqual([
    '€90,071,992,547,409.90',
    '€90,071,992,547,409.91',
  ]);
});

it('switches chart dates, weekdays and large paid counts together and back', () => {
  for (const [locale, month, day, paid] of [
    ['en', 'Jan', 'Monday', 'paid visits'],
    ['pl', 'sty', 'poniedziałek', 'opłaconych wizyt'],
    ['uk', 'січ', 'понеділок', 'оплачений візит'],
    ['ru', 'янв', 'понедельник', 'оплаченный визит'],
    ['en', 'Jan', 'Monday', 'paid visits'],
  ] as const) {
    expect(reportDate('2028-01-03', locale)).toBe(`3 ${month}`);
    expect(weekdayLong(1, locale)).toBe(day);
    expect(reportCount(locale, 'paid', Number.MAX_SAFE_INTEGER)).toBe(`9007199254740991 ${paid}`);
  }
});
