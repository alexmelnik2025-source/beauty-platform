import { expect, it } from 'vitest';
import { todayIn } from '../src/day';
import { monthDay, settleKey, shortDate, windowOpen, type Settle } from '../src/settleWindow';

const shift: Settle = {
  staffId: 's',
  date: '2026-12-31',
  required: false,
  missing: 0,
  missingGrosze: 0,
};
const idle = { held: false, settling: undefined, closed: null };

it('keeps the previous shift separate at Warsaw midnight before UTC midnight', () => {
  const local = (instant: string) => todayIn('Europe/Warsaw', new Date(instant));
  expect(local('2026-12-31T22:59:59.999Z')).toBe(shift.date);
  const next = {
    ...shift,
    date: local('2026-12-31T23:00:00Z'),
    missing: 1,
    missingGrosze: 4_000_000_001,
  };
  expect(shortDate(next.date)).toBe('01.01');
  expect(monthDay(next.date, 'ru')).toBe('1 января');
  const closed = settleKey(shift);
  expect(windowOpen({ ...idle, closed, settle: shift })).toBe(false);
  expect(windowOpen({ ...idle, closed, settle: next })).toBe(true);
  expect(windowOpen({ ...idle, settling: next.date, settle: { ...shift, required: true } })).toBe(
    true,
  );
});

it.each([
  { staffId: '' },
  { required: undefined },
  { missing: undefined },
  { missing: 1, missingGrosze: undefined },
  { missingGrosze: NaN },
])('does not open a broken reminder %j', (patch) => {
  expect(windowOpen({ ...idle, settle: { ...shift, ...patch } as Settle })).toBe(false);
});
