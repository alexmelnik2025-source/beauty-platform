import { expect, it } from 'vitest';
import { blockRange } from '../src/blocks';

const zone = 'Europe/Warsaw';

it('rejects a block whose end coincides with or precedes its start across the spring gap', () => {
  expect(blockRange('2027-03-28', '02:15', '03:15', zone)).toBeNull();
  expect(blockRange('2027-03-28', '02:45', '03:15', zone)).toBeNull();
  expect(blockRange('2027-03-28', '01:45', '03:15', zone)).toEqual({
    start: '2027-03-28T01:45:00+01:00',
    end: '2027-03-28T03:15:00+02:00',
  });
});

it('allows a block to end at the following midnight', () => {
  expect(blockRange('2027-10-31', '23:45', '24:00', zone)).toEqual({
    start: '2027-10-31T23:45:00+01:00',
    end: '2027-11-01T00:00:00+01:00',
  });
});
