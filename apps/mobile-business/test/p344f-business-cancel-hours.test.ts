import { describe, expect, it } from 'vitest';
import { outsideHours } from '../src/outsideHours';
import { cancelRequiresOwner } from '../src/visitCancelRule';

describe('visit cancellation', () => {
  it('reaches the deadline at the second 02:30 in Warsaw, not the first', () => {
    const start = Date.parse('2026-10-24T15:30:00+02:00');
    expect(cancelRequiresOwner(start, 'staff', Date.parse('2026-10-25T02:30:00+02:00'))).toBe(
      false,
    );
    expect(cancelRequiresOwner(start, 'staff', Date.parse('2026-10-25T02:29:00+01:00'))).toBe(
      false,
    );
    expect(cancelRequiresOwner(start, 'staff', Date.parse('2026-10-25T02:30:00+01:00'))).toBe(true);
  });

  it('applies the owner restriction at salon midnight while UTC is still in December', () => {
    const start = Date.parse('2026-12-31T12:00:00+05:45');
    const midnight = Date.parse('2026-12-31T18:15:00Z');
    expect(cancelRequiresOwner(start, 'manager', midnight - 60_000)).toBe(false);
    expect(cancelRequiresOwner(start, 'manager', midnight)).toBe(true);
    expect(cancelRequiresOwner(start, 'owner', midnight)).toBe(false);
  });
});

describe('outside hours', () => {
  function hours(
    date: string,
    zone: string,
    intervals: { start: string; end: string }[],
    minutes: number,
  ) {
    const staff = [{ id: 'a', displayName: 'Anna', days: [{ date, intervals }] }];
    return outsideHours(true, { staff, timeOff: [] }, 'a', date, zone, minutes)!;
  }

  it('allows manual times on a scheduled day off through the last five-minute slot in New York', () => {
    const day = hours('2026-12-31', 'America/New_York', [], 5);
    expect(day.before).toBeNull();
    expect(day.after).toBeNull();
    expect(day.start('23:54')).toBeNull();
    expect(day.start('23:55')).toBe('2027-01-01T04:55:00.000Z');
  });

  it.each([
    ['2026-03-29', 60, '2026-03-29T00:30:00.000Z'],
    ['2026-10-25', 180, '2026-10-24T23:30:00.000Z'],
  ] as const)(
    'counts elapsed minutes inside the Warsaw shift on %s',
    (date, minutes, expectedStart) => {
      const shifts = [{ start: '01:30', end: '03:30' }];
      expect(hours(date, 'Europe/Warsaw', shifts, minutes).start('01:30')).toBeNull();
      expect(hours(date, 'Europe/Warsaw', shifts, minutes + 1).start('01:30')).toBe(expectedStart);
    },
  );
});
