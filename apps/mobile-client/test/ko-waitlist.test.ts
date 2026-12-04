import { expect, it } from 'vitest';
import { waitlistChoice } from '../src/waitlist';

it.each(['', '   ', '600x111222', '+0 600 111 222'])(
  'requires a valid phone only for automatic booking (%j)',
  (phone) => {
    expect(waitlistChoice(false, ' Anna ', true, phone, 'Europe/Warsaw')).toEqual({
      kind: 'phone',
    });
    expect(waitlistChoice(false, ' Anna ', false, phone, 'Europe/Warsaw')).toEqual({
      kind: 'join',
      name: 'Anna',
      phone: null,
    });
  },
);
