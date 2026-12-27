import { expect, it } from 'vitest';
import { earnAmount } from '../src/loyalty/loyalty-ledger';
import { couponExpiry } from '../src/loyalty/salon-bonuses';

it.each([
  // Issued on 1 March in Warsaw, still 28 February in UTC.
  ['Europe/Warsaw', '2026-02-28T23:30:00Z', '2026-03-31T22:00:00.000Z'],
  ['Europe/Warsaw', '2026-10-01T10:00:00Z', '2026-10-31T23:00:00.000Z'],
  ['America/New_York', '2026-03-01T01:00:00Z', '2026-03-31T04:00:00.000Z'],
])(
  'a 30-day coupon issued in %s at %s lasts through the last local day',
  (zone, issued, expiry) => {
    expect(couponExpiry(30, zone, Date.parse(issued)).toISOString()).toBe(expiry);
  },
);

it('rounds fractional grosze down and preserves large whole amounts', () => {
  expect(earnAmount({ cashbackPercent: 0.5 }, undefined, 1)).toBe(0);
  expect(earnAmount({ cashbackPercent: 100 }, undefined, 9_999_999_999)).toBe(9_999_999_999);
});
