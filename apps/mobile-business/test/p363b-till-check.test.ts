import { expect, it, vi } from 'vitest';
import type { TillCheck } from '../src/api';
import { pl } from '../src/locales/pl';
import { parseTerminalAmount, parseTillAmount, tillWarnings } from '../src/tillCheck';

it.each(['', '\t\u00a0\u202f\n'])('treats a blank count %j as missing on both sides', (input) => {
  expect(parseTillAmount(input)).toBeNull();
  expect(parseTerminalAmount(input)).toBeNull();
});

it('does not format a discrepancy for an empty check even with stale warning flags', () => {
  const empty = {
    expectedGrosze: null,
    countedGrosze: null,
    differenceGrosze: null,
    warning: true,
  };
  const date = '2027-01-04';
  const check: TillCheck = {
    date,
    currency: 'PLN',
    thresholdGrosze: 0,
    cash: empty,
    card: empty,
    week: {
      from: date,
      to: date,
      countedDays: 0,
      warningDays: 0,
      cashDifferenceGrosze: 0,
      cardDifferenceGrosze: 0,
    },
  };
  const money = vi.fn(String);
  expect(tillWarnings(check, pl, money)).toEqual([]);
  expect(money).not.toHaveBeenCalled();
});
