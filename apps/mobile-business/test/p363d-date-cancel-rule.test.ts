import { describe, expect, it } from 'vitest';
import { dateFormatter } from '../src/dateFormatter';
import { cancelRequiresOwner } from '../src/visitCancelRule';

describe('salon clock', () => {
  it.each([
    ['2026-03-29T01:00:00Z', '01:59', '03:00'],
    ['2026-10-25T01:00:00Z', '02:59', '02:00'],
  ])('follows the Warsaw clock change at %s', (instant, before, after) => {
    const clock = dateFormatter({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const warsaw = clock('en-GB', 'Europe/Warsaw');
    const transition = Date.parse(instant);
    expect(warsaw.format(transition - 1)).toBe(before);
    expect(warsaw.format(transition)).toBe(after);
  });

  it('rejects an unknown first zone and uses the corrected salon zone at midnight', () => {
    const clock = dateFormatter({
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: 'UTC',
    });
    expect(() => clock('en-GB', 'Unknown/Salon')).toThrow(RangeError);

    const salon = clock('en-GB', 'Asia/Kathmandu');
    const midnight = Date.parse('2026-12-31T18:15:00Z');
    expect(salon.format(midnight - 1)).toBe('23:59');
    expect(salon.format(midnight)).toBe('00:00');
  });
});

describe('visit cancellation between Warsaw midnights', () => {
  const start = Date.parse('2026-10-25T00:00:00+02:00');
  // The repeated hour puts the next midnight 25 hours after the visit started.
  const nextMidnight = Date.parse('2026-10-26T00:00:00+01:00');

  it.each(['staff', 'manager', 'owner'] as const)(
    'allows %s to cancel at the exact start',
    (role) => {
      expect(cancelRequiresOwner(start, role, start)).toBe(false);
    },
  );

  it('still requires the owner after 25 hours', () => {
    expect(cancelRequiresOwner(start, 'staff', nextMidnight)).toBe(true);
    expect(cancelRequiresOwner(start, 'manager', nextMidnight)).toBe(true);
    expect(cancelRequiresOwner(start, 'owner', nextMidnight)).toBe(false);
  });
});
