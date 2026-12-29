import { expect, it } from 'vitest';
import { fiscalReport } from '../src/settlement';
import { monthDay, settleKey, shortDate, windowOpen, type Settle } from '../src/settleWindow';

const shift: Settle = {
  date: '2026-12-31',
  staffId: 'a',
  required: false,
  missing: 0,
  missingGrosze: 0,
};
const idle = { closed: null, settling: undefined, held: false };

it.each(['', '2026-02-29', '2026-12-31T23:30:00-05:00', undefined])(
  'does not open a settlement for an invalid salon day (%s)',
  (date) => {
    const settle = { ...shift, date } as Settle;
    expect(windowOpen({ ...idle, settle })).toBe(false);
  },
);

it.each(['', '2026-02-29', undefined])('keeps invalid dates out of both labels (%s)', (date) => {
  expect.soft(shortDate(date as string)).toBe('');
  expect.soft(monthDay(date as string, 'pl')).toBe('');
});

it('keeps a zero-missing shift available and scopes dismissal to the salon day', () => {
  expect(windowOpen({ ...idle, settle: null })).toBe(false);
  const closed = settleKey(shift);
  expect(windowOpen({ ...idle, closed, settle: shift })).toBe(false);
  const next = { ...shift, date: '2027-01-01' };
  expect(windowOpen({ ...idle, closed, settle: next })).toBe(true);
  expect(monthDay(next.date, 'pl')).toBe('1 stycznia');
  expect(shortDate('2028-02-29')).toBe('29.02');
});

it('compares whole grosze without rounding a fractional grosz or losing zeroes', () => {
  expect(fiscalReport('0,30', true, '0.10', '0,2')).toEqual({
    totalGrosze: 30,
    servicesGrosze: 10,
    productsGrosze: 20,
  });
  expect(fiscalReport('0', true, '0', '0')).toEqual({
    totalGrosze: 0,
    servicesGrosze: 0,
    productsGrosze: 0,
  });
  expect(fiscalReport('0.30', true, '0.105', '0.195')).toBeNull();
  expect(fiscalReport('0.30', true, '0.10', '0.19')).toBeNull();
});
