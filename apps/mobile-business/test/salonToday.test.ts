import { describe, expect, it } from 'vitest';
import { todayIn } from '../src/day';
import { salonNow } from '../src/openNow';
import { weekStart } from '../src/week';

describe('the salon calendar date', () => {
  it.each([
    ['2026-12-05T22:59Z', '2026-12-05', 23 * 60 + 59],
    ['2026-12-05T23:00Z', '2026-12-06', 0],
    ['2026-12-06T00:14Z', '2026-12-06', 74],
    ['2026-03-29T00:59Z', '2026-03-29', 119],
    ['2026-03-29T01:00Z', '2026-03-29', 180],
    ['2026-03-29T22:00Z', '2026-03-30', 0],
    ['2026-10-25T00:14Z', '2026-10-25', 134],
    ['2026-10-25T01:14Z', '2026-10-25', 134],
    ['2026-10-25T22:59Z', '2026-10-25', 1439],
  ] as const)('uses Warsaw calendar fields at %s', (instant, date, minute) => {
    const now = new Date(instant);
    expect(todayIn('Europe/Warsaw', now)).toBe(date);
    expect(todayIn(undefined, now)).toBe(date);
    expect(salonNow(now.getTime(), '')).toMatchObject({ date, minute });
  });

  it('opens the week containing the salon date at 01:14 in Warsaw', () => {
    const now = new Date('2026-12-06T00:14Z');
    expect(weekStart(todayIn('Europe/Warsaw', now))).toBe('2026-11-30');
    expect(todayIn('America/Los_Angeles', now)).toBe('2026-12-05');
  });
});
