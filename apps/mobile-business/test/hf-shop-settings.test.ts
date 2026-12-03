import { expect, it } from 'vitest';
import { reservationDaysValue } from '../src/businessMenu';

it.each(['', ' ', '0', '91', '100', '-1', '+1', '1.5', '1e1'])(
  'rejects invalid reservation period %j',
  (input) => expect(reservationDaysValue(input)).toBeNull(),
);

it.each([
  ['1', 1],
  [' 07 ', 7],
  ['90', 90],
] as const)('accepts reservation period %j', (input, expected) =>
  expect(reservationDaysValue(input)).toBe(expected),
);
